#!/usr/bin/env bash
# backup_host_db.sh — verified backup of a PostgreSQL database that runs on the host.
#
# For servers where PostgreSQL is not in Docker, so scripts/backup.sh does not apply.
# Installed as /usr/local/sbin/mri-db-backup and run daily by infra/systemd/mri-db-backup.timer
# as the postgres user (peer authentication, so no password is stored). See docs/runbook.md §3.
#
# A dump gets its final name only after it has been read back to the end, and older dumps are
# removed only after that, so a failed run never costs an existing backup.
#
# Settings (environment):
#   BACKUP_DB            database to dump                        (default mri_platform)
#   BACKUP_DIR           directory that keeps the dumps          (default /var/backups/mri-platform-db)
#   BACKUP_KEEP_DAYS     remove dumps older than this            (default 30, NFR-034)
#   BACKUP_KEEP_MIN      ...but always keep this many newest     (default 7)
#   BACKUP_GPG_KEY_FILE  public key file; when set, dumps are encrypted to it
#   PG_BIN               directory holding pg_dump, pg_restore   (default: found on PATH)
#   PGHOST, PGUSER, ...  the usual libpq settings

set -euo pipefail
umask 077
export LC_ALL=C

DB="${BACKUP_DB:-mri_platform}"
DIR="${BACKUP_DIR:-/var/backups/mri-platform-db}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
KEEP_MIN="${BACKUP_KEEP_MIN:-7}"
KEY_FILE="${BACKUP_GPG_KEY_FILE:-}"
PG_DUMP="${PG_BIN:+$PG_BIN/}pg_dump"
PG_RESTORE="${PG_BIN:+$PG_BIN/}pg_restore"

partial=""
gpg_home=""

cleanup() {
  local status=$?
  if [[ -n "$partial" ]]; then rm -f -- "$partial" "$partial.gpg"; fi
  if [[ -n "$gpg_home" ]]; then rm -rf -- "$gpg_home"; fi
  if (( status != 0 )); then echo "ERROR: backup of $DB FAILED (exit $status)" >&2; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

# ── Settings ─────────────────────────────────────────────────────────────────
[[ "$DB" =~ ^[A-Za-z0-9_]+$ ]] || fail "BACKUP_DB may only contain letters, digits and _"
[[ "$DIR" == /?* ]] || fail "BACKUP_DIR must be an absolute path"
[[ "$KEEP_DAYS" =~ ^[1-9][0-9]{0,4}$ ]] || fail "BACKUP_KEEP_DAYS must be a whole number, 1 or more"
[[ "$KEEP_MIN" =~ ^[1-9][0-9]{0,4}$ ]] || fail "BACKUP_KEEP_MIN must be a whole number, 1 or more"
[[ -z "$KEY_FILE" || -r "$KEY_FILE" ]] || fail "cannot read BACKUP_GPG_KEY_FILE ($KEY_FILE)"
command -v "$PG_DUMP" >/dev/null || fail "$PG_DUMP not found"
command -v "$PG_RESTORE" >/dev/null || fail "$PG_RESTORE not found"

# ── Backup directory: private, and only one run at a time ───────────────────
[[ ! -L "$DIR" ]] || fail "$DIR is a symbolic link"
mkdir -p -- "$DIR" || fail "cannot create $DIR"
[[ -O "$DIR" ]] || fail "$DIR is not owned by the user running the backup"
chmod 0700 -- "$DIR" || fail "cannot restrict $DIR"

exec 9>"$DIR/.lock"
flock -n 9 || fail "another backup is already running"
# Left behind by a run that was killed; safe to remove while holding the lock.
rm -f -- "$DIR"/*.partial "$DIR"/*.partial.gpg
rm -rf -- "$DIR"/.gpg.*

# ── Dump, then prove the dump can be read ───────────────────────────────────
stamp="$(date -u +%Y%m%d_%H%M%S)"
name="${DB}_${stamp}.dump"
if [[ -n "$KEY_FILE" ]]; then name="$name.gpg"; fi
[[ ! -e "$DIR/$name" ]] || fail "$name already exists"

partial="$DIR/${DB}_${stamp}.dump.partial"
"$PG_DUMP" --format=custom --no-password --file="$partial" "$DB" || fail "pg_dump failed"

contents="$("$PG_RESTORE" --list "$partial")" || fail "the dump cannot be listed"
tables="$(grep -c ' TABLE DATA ' <<<"$contents" || true)"
(( tables > 0 )) || fail "the dump holds no table data"
# --list only reads the table of contents; this reads and decompresses every block.
"$PG_RESTORE" --file=/dev/null "$partial" || fail "the dump cannot be read to the end"

# ── Publish under the final name ────────────────────────────────────────────
if [[ -n "$KEY_FILE" ]]; then
  gpg_home="$(mktemp -d "$DIR/.gpg.XXXXXX")"
  gpg --homedir "$gpg_home" --batch --quiet --recipient-file "$KEY_FILE" \
    --output "$partial.gpg" --encrypt "$partial" || fail "encryption failed"
  mv -- "$partial.gpg" "$DIR/$name"
  rm -f -- "$partial"
else
  mv -- "$partial" "$DIR/$name"
  echo "WARNING: the dump is not encrypted (BACKUP_GPG_KEY_FILE is not set)"
fi
sync "$DIR/$name" "$DIR"

# ── Retention: only reached after a good new dump ───────────────────────────
cutoff="$(date -u -d "$KEEP_DAYS days ago" +%Y%m%d_%H%M%S)"
# Newest first: the names differ only in their UTC timestamp.
mapfile -t dumps < <(find "$DIR" -maxdepth 1 -type f -printf '%f\n' \
  | { grep -E "^${DB}_[0-9]{8}_[0-9]{6}\.dump(\.gpg)?\$" || true; } | sort -r)

kept=0
removed=0
for file in "${dumps[@]}"; do
  taken="${file#"${DB}_"}"
  taken="${taken:0:15}"
  if (( kept >= KEEP_MIN )) && [[ "$taken" < "$cutoff" && "$file" != "$name" ]]; then
    rm -f -- "$DIR/$file" || fail "cannot remove old dump $file"
    removed=$((removed + 1))
  else
    kept=$((kept + 1))
  fi
done

echo "backup of $DB ok: $name ($(stat -c %s "$DIR/$name") bytes, $tables tables); $kept kept, $removed removed"
