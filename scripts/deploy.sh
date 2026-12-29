#!/usr/bin/env bash
# MNH MRI Platform — deployment script
#
# Usage:
#   ./scripts/deploy.sh deploy    Git push + sync + pull images + restart stack
#   ./scripts/deploy.sh sync      Copy the compose and infra/ files of origin/main to the server
#   ./scripts/deploy.sh updates   Publish the prepared desktop release to the server's desktop clients
#   ./scripts/deploy.sh status    Show running container status
#   ./scripts/deploy.sh logs      Tail all container logs
#
# Images are published only by the Deploy workflow (.github/workflows/deploy.yml), after approval: the server
# installs a new "-latest" image by itself, so never push one from a developer's computer.
#
# Prerequisites:
#   - SSH alias "mri-server" in ~/.ssh/config

set -euo pipefail

# ── Config ────────────────────────────────────────────────────────────────────
SSH_HOST="mri-server"
REPO_DIR="/www/wwwroot/mri-platform"
SECRETS_FILE="$REPO_DIR/env/secrets.env"
COMPOSE="docker compose --env-file $SECRETS_FILE -f docker-compose.yml -f docker-compose.prod.yml"

# The tracked files the server reads. .env, env/, certificates and updates/ belong to the server: never add them.
SERVER_FILES=(
  docker-compose.yml docker-compose.prod.yml docker-compose.burner.yml
  infra/nginx/nginx.conf
  infra/orthanc
  infra/ohif/app-config.js infra/ohif/mnh-ohif-custom.css infra/ohif/mnh-ohif-custom.js infra/ohif/mnh-logo.png
  infra/postgres/init
  infra/monitoring
)

# Runs on the server. Arguments: staged copy, project folder, "list" or "install". "list" prints each staged file that
# differs from the server's; "install" saves the server's copy under ~/mri-backups and overwrites it.
SYNC_ON_SERVER=$(cat <<'EOF'
set -euo pipefail
umask 022
[[ -f "$2/docker-compose.yml" ]] || { echo "✗ $2 is not the project folder" >&2; exit 1; }
backup="$HOME/mri-backups/config-$(date +%Y%m%d-%H%M%S)"
cd "$1"
find . -type f -printf '%P\n' | sort | while IFS= read -r file; do
  target="$2/$file"
  cmp -s "$file" "$target" && continue
  if [[ -d "$target" || ( -e "$target" && ! -w "$target" ) ]]; then
    echo "✗ $target is a folder or is not writable: fix it on the server first" >&2
    exit 1
  fi
  if [[ "$3" == list ]]; then
    echo "$file"
    continue
  fi
  if [[ -e "$target" ]]; then
    mkdir -p "$backup/$(dirname "$file")"
    cp -p "$target" "$backup/$file"
  fi
  mkdir -p "$(dirname "$target")"
  cp "$file" "$target" # written in place, so a container that mounts this one file still sees it
done
if [[ -d "$backup" ]]; then echo "Previous copies saved in $backup"; fi
EOF
)

# ── Helpers ───────────────────────────────────────────────────────────────────
log()  { echo "  $*"; }
ok()   { echo "✓ $*"; }
err()  { echo "✗ $*" >&2; exit 1; }
step() { echo; echo "── $* ──────────────────────────────────────────────"; }

# shellcheck disable=SC2029  # intended: commands are built here, from this script's settings and arguments
remote() { ssh "$SSH_HOST" "$@"; }

# ── sync ──────────────────────────────────────────────────────────────────────
# Never run git in $REPO_DIR: it is not its own clone, so git there resolves to another project's repository.
# The files are copied from this checkout instead.
cmd_sync() {
  step "Sync: copy the config files of origin/main to the server"

  local root staged changed answer
  root="$(dirname "$0")/.."
  git -C "$root" fetch -q origin main

  staged=$(remote "mktemp -d")
  # shellcheck disable=SC2064  # expand $staged now: it is out of scope when the trap runs
  trap "remote \"rm -rf '$staged'\"" EXIT
  # Line endings as committed: a Windows checkout would otherwise send CRLF files to Linux.
  git -C "$root" -c core.autocrlf=false -c core.eol=lf archive origin/main -- "${SERVER_FILES[@]}" |
    remote "tar -x -C '$staged'"

  changed=$(remote "bash -s -- '$staged' '$REPO_DIR' list" <<<"$SYNC_ON_SERVER")
  if [[ -z "$changed" ]]; then
    ok "Server files are already up to date"
    return
  fi

  log "These server files differ from origin/main and will be replaced (edits made on the server are lost):"
  echo "$changed"
  read -r -p "Replace them? [y/N] " answer || answer=""
  [[ "$answer" == [yY] ]] || err "Stopped: no server file was changed"

  remote "bash -s -- '$staged' '$REPO_DIR' install" <<<"$SYNC_ON_SERVER"
  remote "cd $REPO_DIR && $COMPOSE config -q" || err "docker compose rejects the new files: fix them or restore the backup"
  ok "Server files updated"
  log "A running container does not reload a replaced file by itself: restart the services concerned."
}

# ── deploy ────────────────────────────────────────────────────────────────────
# Copies the config files to the server, pulls the latest images from Docker
# Hub, and restarts the containers. No need to log into the server manually.
cmd_deploy() {
  step "Deploy: git push → copy config → pull images → restart stack"

  # Push local commits to GitHub first
  log "Pushing local commits to GitHub..."
  git push origin main
  ok "Code pushed to GitHub"

  log "Checking SSH connection to $SSH_HOST..."
  remote "echo 'SSH OK'" || err "Cannot reach $SSH_HOST — check ~/.ssh/config"

  # Update docker-compose.yml and other config files on the server
  cmd_sync

  # Pull latest custom images from Docker Hub
  log "Pulling latest images from Docker Hub..."
  remote "cd $REPO_DIR && $COMPOSE pull web api ohif inference"
  ok "Images pulled"

  # Restart all containers with new images
  log "Restarting containers..."
  remote "cd $REPO_DIR && $COMPOSE up -d --remove-orphans"
  ok "Stack restarted"

  # No `docker image prune` here: it also removes other applications' images, and Watchtower removes what it replaces.

  sleep 3
  cmd_status

  ok "Server updated → http://pacs.mloganzila.or.tz"
}

# ── updates ───────────────────────────────────────────────────────────────────
# Copies a prepared desktop release (desktop/: npm run publish-update) into the server's updates/ folder, where the
# desktop clients look for it. Each file is uploaded under a temporary name and moved into place. latest.json goes last,
# so no client reads of a release before its installer is there.
cmd_updates() {
  step "Updates: publish the prepared desktop release to the server"

  local dir version file answer part
  dir="${2:-$(dirname "$0")/../desktop/release/updates}"
  [[ -f "$dir/latest.json" && -f "$dir/latest.json.sig" ]] ||
    err "No prepared release in $dir: run 'npm run publish-update' in desktop/ first"
  version=$(sed -n 's/.*"version": *"\([0-9]\{1,\}\.[0-9]\{1,\}\.[0-9]\{1,\}\)".*/\1/p' "$dir/latest.json")
  [[ -n "$version" ]] || err "latest.json in $dir names no version"
  file="MNH-Mloganzila PACS-Setup-$version.exe"
  [[ -f "$dir/$file" ]] || err "$file is not in $dir"

  read -r -p "Offer version $version to every desktop client of $SSH_HOST? [y/N] " answer || answer=""
  [[ "$answer" == [yY] ]] || err "Stopped: nothing was published"

  for part in "$file" latest.json.sig latest.json; do
    log "Uploading $part..."
    remote "umask 022 && cat > '$REPO_DIR/updates/.upload' && mv -f '$REPO_DIR/updates/.upload' '$REPO_DIR/updates/$part'" <"$dir/$part"
  done
  ok "Version $version published → http://pacs.mloganzila.or.tz/updates/latest.json"
}

# ── status ────────────────────────────────────────────────────────────────────
cmd_status() {
  step "Status: pilot server containers"
  remote "cd $REPO_DIR && $COMPOSE ps"
}

# ── logs ─────────────────────────────────────────────────────────────────────
cmd_logs() {
  SERVICE="${2:-}"
  step "Logs${SERVICE:+: $SERVICE}"
  remote "cd $REPO_DIR && $COMPOSE logs --tail=100 --follow ${SERVICE}"
}

# ── Entry point ───────────────────────────────────────────────────────────────
case "${1:-help}" in
  deploy)  cmd_deploy ;;
  sync)    cmd_sync ;;
  updates) cmd_updates "$@" ;;
  status)  cmd_status ;;
  logs)    cmd_logs "$@" ;;
  help|*)
    cat <<EOF
Usage: $0 <command>

Commands:
  deploy     git push + sync + pull images + restart containers
  sync       Copy the compose and infra/ files of origin/main to the server (keeps backups)
  updates    Publish the prepared desktop release (desktop/release/updates) to the server
  status     Show live container status on the server
  logs [svc] Tail logs (all services, or one — e.g. logs api)

Workflow:
  1. Merge your change into main (CI must pass)
  2. Approve the Deploy run on GitHub: it publishes the images, and the server installs them within minutes
  3. If compose or infra/ files changed: git pull on main, then ./scripts/deploy.sh deploy

Prerequisites:
  - SSH alias "mri-server" configured in ~/.ssh/config
EOF
    exit 1
    ;;
esac
