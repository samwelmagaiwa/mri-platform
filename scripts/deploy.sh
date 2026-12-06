#!/usr/bin/env bash
# MNH MRI Platform — deployment script
#
# Usage:
#   ./scripts/deploy.sh release   Git push + build images + push to Docker Hub
#   ./scripts/deploy.sh deploy    SSH → git pull + pull images + restart stack
#   ./scripts/deploy.sh cleanup   Remove dangling images on the server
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

# ── deploy ────────────────────────────────────────────────────────────────────
# SSHs into the server, updates docker-compose.yml via git pull, pulls the
# latest images from Docker Hub, and restarts all containers.
# No need to log into the server manually.
cmd_deploy() {
  step "Deploy: git push → SSH → git pull → pull images → restart stack"

  # Push local commits to GitHub first
  log "Pushing local commits to GitHub..."
  git push origin main
  ok "Code pushed to GitHub"

  log "Checking SSH connection to $SSH_HOST..."
  remote "echo 'SSH OK'" || err "Cannot reach $SSH_HOST — check ~/.ssh/config"

  # Update docker-compose.yml and other config files on the server
  log "Updating config files on server (git pull)..."
  remote "cd $REPO_DIR && git pull origin main"
  ok "Server config updated"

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
  cleanup) cmd_cleanup ;;
  status)  cmd_status ;;
  logs)    cmd_logs "$@" ;;
  help|*)
    cat <<EOF
Usage: $0 <command>

Commands:
  release    Git push + build Docker images + push to Docker Hub
  deploy     git push + SSH: git pull + pull images + restart containers
  cleanup    Remove dangling (<none>) images on the server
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
