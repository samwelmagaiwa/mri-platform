#!/usr/bin/env bash
# MNH MRI Platform — deployment script
#
# Usage:
#   ./scripts/deploy.sh release   Git push + build images + push to Docker Hub
#   ./scripts/deploy.sh deploy    Git push + sync + pull images + restart stack
#   ./scripts/deploy.sh sync      Copy the compose and infra/ files of origin/main to the server
#   ./scripts/deploy.sh cleanup  Remove dangling images on the server
#   ./scripts/deploy.sh status    Show running container status
#   ./scripts/deploy.sh logs      Tail all container logs
#
# Prerequisites:
#   - Docker Desktop running (for release)
#   - SSH alias "mri-server" in ~/.ssh/config

set -euo pipefail

# ── Config ────────────────────────────────────────────────────────────────────
SSH_HOST="mri-server"
REPO_DIR="/www/wwwroot/mri-platform"
SECRETS_FILE="$REPO_DIR/env/secrets.env"
COMPOSE="docker compose --env-file $SECRETS_FILE -f docker-compose.yml -f docker-compose.prod.yml"
DOCKER_HUB_USER="samwelmagaiwa"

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

remote() { ssh "$SSH_HOST" "$@"; }

# ── release ───────────────────────────────────────────────────────────────────
# Pushes code to git, builds Docker images, and pushes them to Docker Hub.
# Run this from your local PC after committing your changes.
cmd_release() {
  step "Release: git push → build → Docker Hub"

  # 1. Push code to GitHub
  log "Pushing code to GitHub..."
  git push origin main
  ok "Code pushed to GitHub"

  # 2. Build Docker images locally
  log "Logging in to Docker Hub..."
  docker login -u "$DOCKER_HUB_USER"

  log "Building all custom images..."
  docker compose build --parallel \
    --build-arg BUILDKIT_INLINE_CACHE=1

  # 3. Push images to Docker Hub
  log "Pushing images to Docker Hub..."
  docker compose push web api ohif inference

  ok "Done — images on Docker Hub: web-latest, api-latest, ohif-latest, inference-latest"
  echo
  echo "  Next step: ./scripts/deploy.sh deploy"
}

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

  # Remove old dangling images
  cmd_cleanup

  sleep 3
  cmd_status

  ok "Server updated → http://pacs.mloganzila.or.tz"
}

# ── cleanup ───────────────────────────────────────────────────────────────────
cmd_cleanup() {
  step "Cleanup: remove dangling images on the server"

  log "Checking for dangling (<none>) images..."
  DANGLING=$(remote "docker images -f dangling=true -q")

  if [[ -z "$DANGLING" ]]; then
    ok "No dangling images found — server is clean"
    return
  fi

  log "Found dangling images:"
  remote "docker images -f dangling=true"

  log "Removing dangling images..."
  remote "docker image prune -f"
  ok "Dangling images removed"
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
  release) cmd_release ;;
  deploy)  cmd_deploy ;;
  sync)    cmd_sync ;;
  cleanup) cmd_cleanup ;;
  status)  cmd_status ;;
  logs)    cmd_logs "$@" ;;
  help|*)
    cat <<EOF
Usage: $0 <command>

Commands:
  release    Git push + build Docker images + push to Docker Hub
  deploy     git push + sync + pull images + restart containers
  sync       Copy the compose and infra/ files of origin/main to the server (keeps backups)
  cleanup   Remove dangling (<none>) images on the server
  status     Show live container status on the server
  logs [svc] Tail logs (all services, or one — e.g. logs api)

Workflow:
  1. Make your changes and git commit
  2. ./scripts/deploy.sh deploy    ← git push + updates server automatically
     (if Dockerfile changed: run release first, then deploy)

Prerequisites:
  - Docker Desktop running (for release)
  - SSH alias "mri-server" configured in ~/.ssh/config
EOF
    exit 1
    ;;
esac
