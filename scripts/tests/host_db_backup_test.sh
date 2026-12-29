#!/usr/bin/env bash
# Tests for backup_host_db.sh and restore_drill_host_db.sh. Needs Linux (POSIX file modes,
# flock, gpg) but no PostgreSQL or Docker: pg_dump, pg_restore and docker are stand-ins.
#
# Usage: bash scripts/tests/host_db_backup_test.sh

set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
backup="$here/../backup_host_db.sh"
drill="$here/../restore_drill_host_db.sh"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin"

cat >"$work/bin/pg_dump" <<'STUB'
#!/usr/bin/env bash
for arg in "$@"; do [[ "$arg" == --file=* ]] && out="${arg#--file=}"; done
echo 'fake dump contents' >"$out"
[[ "${STUB_DUMP:-ok}" != fail ]]
STUB
cat >"$work/bin/pg_restore" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  --list)
    [[ "${STUB_LIST:-ok}" != fail ]] || exit 1
    echo '1; 1259 1 TABLE public users app'
    [[ "${STUB_LIST:-ok}" == notables ]] || echo '2; 0 1 TABLE DATA public users app'
    ;;
  --file=*) [[ "${STUB_READ:-ok}" != fail ]] ;;
esac
STUB
cat >"$work/bin/docker" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>"$STUB_LOG"
case "$*" in
  *' pg_restore '*) cat >/dev/null; [[ "${STUB_RESTORE:-ok}" != fail ]] ;;
  *attachedfiles*) printf 'aabb0000-0000-0000-0000-000000000001\nccdd0000-0000-0000-0000-000000000002\n' ;;
  *' psql '*) cat >/dev/null; printf 'public.users 3\npublic.studies 4\n' ;;
esac
STUB
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH"

passed=0
failed=0
check() { # check <description> <command...>
  local what="$1"
  shift
  if "$@"; then
    passed=$((passed + 1))
  else
    failed=$((failed + 1))
    echo "FAIL: $what"
    sed 's/^/    | /' "$work/out" 2>/dev/null
  fi
}

dir=""
status=0
fresh() { dir="$(mktemp -d "$work/case.XXXXXX")/dumps"; }
run() { # run [VAR=value...]
  env BACKUP_DIR="$dir" "$@" bash "$backup" >"$work/out" 2>&1
  status=$?
}
seed() { # seed <date expression>, creates an earlier dump of that age
  mkdir -p "$dir"
  echo old >"$dir/mri_platform_$(date -u -d "$1" +%Y%m%d_%H%M%S).dump"
}
dumps() { find "$dir" -maxdepth 1 -type f -name '*.dump*' -printf '%f\n' 2>/dev/null | sort; }
count() { dumps | wc -l; }
leftovers() { find "$dir" -maxdepth 1 \( -name '*.partial*' -o -name '.gpg.*' \) | wc -l; }
said() { grep -q -- "$1" "$work/out"; }

# ── A good run ───────────────────────────────────────────────────────────────
fresh
run
check "a good run succeeds" test "$status" -eq 0
check "it keeps one dump" test "$(count)" -eq 1
check "named for the database and UTC time" \
  grep -qE '^mri_platform_[0-9]{8}_[0-9]{6}\.dump$' <<<"$(dumps)"
check "the dump is owner-only" test "$(stat -c %a "$dir/$(dumps)")" = 600
check "the directory is owner-only" test "$(stat -c %a "$dir")" = 700
check "no partial file remains" test "$(leftovers)" -eq 0
check "it warns that the dump is not encrypted" said 'not encrypted'

# ── Failed runs keep nothing new and remove nothing old ──────────────────────
for failure in STUB_DUMP=fail STUB_LIST=fail STUB_LIST=notables STUB_READ=fail; do
  fresh
  seed '400 days ago'
  seed '300 days ago'
  before="$(dumps)"
  run "$failure" BACKUP_KEEP_MIN=1 BACKUP_KEEP_DAYS=1
  check "$failure: exits with an error" test "$status" -ne 0
  check "$failure: says it failed" said 'FAILED'
  check "$failure: earlier dumps untouched, nothing new" test "$(dumps)" = "$before"
  check "$failure: no partial file remains" test "$(leftovers)" -eq 0
done

# ── Retention ────────────────────────────────────────────────────────────────
fresh
for age in 90 80 70 60 50 40; do seed "$age days ago"; done
oldest="$(dumps | head -1)"
touch "$dir/notes.txt" "$dir/orthanc_20200101_000000.dump" "$dir/mri_platform_manual.dump"
run BACKUP_KEEP_MIN=3 BACKUP_KEEP_DAYS=30
check "retention run succeeds" test "$status" -eq 0
check "old dumps beyond the minimum are removed" said '3 kept, 4 removed'
check "the oldest is gone" test ! -e "$dir/$oldest"
check "other files are left alone" test -e "$dir/notes.txt" -a \
  -e "$dir/orthanc_20200101_000000.dump" -a -e "$dir/mri_platform_manual.dump"

fresh
for age in 90 80; do seed "$age days ago"; done
run BACKUP_KEEP_MIN=7 BACKUP_KEEP_DAYS=30
check "the newest dumps stay however old they are" said '3 kept, 0 removed'

fresh
for age in 5 4 3 2 1; do seed "$age days ago"; done
run BACKUP_KEEP_MIN=1 BACKUP_KEEP_DAYS=30
check "dumps inside the retention period all stay" said '6 kept, 0 removed'

# ── Directory and concurrency safety ─────────────────────────────────────────
fresh
mkdir -p "$dir.real"
ln -s "$dir.real" "$dir"
run
check "a symlinked directory is refused" test "$status" -ne 0
check "nothing is written through the link" test -z "$(ls -A "$dir.real")"

fresh
mkdir -p "$dir"
chmod 0755 "$dir"
run
check "a readable directory is tightened" test "$(stat -c %a "$dir")" = 700

fresh
mkdir -p "$dir"
exec 8>"$dir/.lock"
flock -n 8
run
exec 8>&-
check "a second run at the same time is refused" test "$status" -ne 0
check "and says why" said 'already running'

fresh
mkdir -p "$dir"
touch "$dir/mri_platform_20200101_000000.dump.partial"
run
check "a partial file from a killed run is removed" test "$(leftovers)" -eq 0

# ── Settings are validated before anything happens ───────────────────────────
for setting in BACKUP_KEEP_DAYS=0 BACKUP_KEEP_MIN=abc 'BACKUP_DB=x;true' BACKUP_DIR=relative \
  BACKUP_GPG_KEY_FILE=/nonexistent PG_BIN=/nonexistent; do
  fresh
  run "$setting"
  check "$setting is rejected" test "$status" -ne 0
  check "$setting: nothing is created" test ! -e "$dir"
done

# ── Encryption ───────────────────────────────────────────────────────────────
mkdir -m 0700 "$work/gnupg"
gpg --homedir "$work/gnupg" --batch --quiet --passphrase '' \
  --quick-gen-key 'Backup Test <backup@example.invalid>' default default never 2>/dev/null
gpg --homedir "$work/gnupg" --batch --armor --export backup@example.invalid >"$work/backup.pub.asc"

fresh
run BACKUP_GPG_KEY_FILE="$work/backup.pub.asc"
check "an encrypted run succeeds" test "$status" -eq 0
check "only the encrypted dump is kept" grep -qE '^mri_platform_[0-9_]{15}\.dump\.gpg$' <<<"$(dumps)"
check "no plaintext or key material remains" test "$(leftovers)" -eq 0
check "it decrypts to the dump" test "$(gpg --homedir "$work/gnupg" --batch --quiet \
  --decrypt "$dir/$(dumps)" 2>/dev/null)" = 'fake dump contents'

echo 'not a key' >"$work/bad.asc"
fresh
run BACKUP_GPG_KEY_FILE="$work/bad.asc"
check "failing encryption fails the run" test "$status" -ne 0
check "and leaves no dump, encrypted or plain" test "$(count)" -eq 0 -a "$(leftovers)" -eq 0

# ── Restore drill ────────────────────────────────────────────────────────────
export STUB_LOG="$work/docker.log"
drill_run() { # drill_run [argument...]
  : >"$STUB_LOG"
  bash "$drill" "$@" >"$work/out" 2>&1
  status=$?
}
echo 'fake dump contents' >"$work/good.dump"
cp "$work/good.dump" "$work/good.dump.gpg"

drill_run
check "the drill needs a dump" test "$status" -ne 0
drill_run "$work/missing.dump"
check "a missing dump is refused" test "$status" -ne 0
drill_run "$work/good.dump.gpg"
check "an encrypted dump is refused" test "$status" -ne 0
check "without starting a container" test ! -s "$STUB_LOG"

drill_run "$work/good.dump"
check "a good drill succeeds" test "$status" -eq 0
check "it reports tables and rows" said 'restore ok: 2 tables, 7 rows'
check "the container has no network" grep -q -- '--network none' "$STUB_LOG"
check "the data stays in memory" grep -q -- '--tmpfs /pgdata -e PGDATA=/pgdata/db ' "$STUB_LOG"
check "the container is removed" grep -q '^rm -f -v mri-restore-drill-' "$STUB_LOG"

images="$work/images"
mkdir -p "$images/aa/bb" "$images/cc/dd"
echo x >"$images/aa/bb/aabb0000-0000-0000-0000-000000000001"
echo x >"$images/cc/dd/ccdd0000-0000-0000-0000-000000000002.gpg"
RESTORE_IMAGES_DIR="$images" drill_run "$work/good.dump"
check "a drill with every image present succeeds" test "$status" -eq 0
check "and says so, encrypted files included" said 'images ok: all 2 files'
check "it does not need the index's owner role" grep -q -- 'pg_restore .*--no-owner' "$STUB_LOG"
rm "$images/cc/dd/ccdd0000-0000-0000-0000-000000000002.gpg"
RESTORE_IMAGES_DIR="$images" drill_run "$work/good.dump"
check "a missing image fails the drill" test "$status" -ne 0
check "and says how many" said '1 of 2 image files'
RESTORE_IMAGES_DIR="$work/nowhere" drill_run "$work/good.dump"
check "a wrong images folder is refused" test "$status" -ne 0

STUB_RESTORE=fail drill_run "$work/good.dump"
check "a dump that does not restore fails the drill" test "$status" -ne 0
check "and the container is still removed" grep -q '^rm -f -v mri-restore-drill-' "$STUB_LOG"

echo "$passed passed, $failed failed"
test "$failed" -eq 0
