#!/usr/bin/env bash
# MNH MRI Platform — deployment script
#
# Usage:
#   ./scripts/deploy.sh release   Build images and push to Docker Hub
#   ./scripts/deploy.sh deploy    First-time server setup (SSH → server)
#   ./scripts/deploy.sh update    Pull latest images and restart containers
#   ./scripts/deploy.sh status    Show running container status
#   ./scripts/deploy.sh logs      Tail all container logs
#
# Prerequisites:
#   - Docker Desktop running (for release)
#   - SSH alias "mri-server" in ~/.ssh/config (created by setup)
#   - WATCHTOWER_TOKEN exported or in .env.deploy (for update via HTTP)

set -euo pipefail

# ── Config ────────────────────────────────────────────────────────────────────
SSH_HOST="mri-server"
REPO_DIR="/www/wwwroot/mri-platform"
SECRETS_FILE="$REPO_DIR/env/secrets.env"
# --env-file loads secrets.env for compose variable substitution (distinct from env_file in compose)
COMPOSE="docker compose --env-file $SECRETS_FILE -f docker-compose.yml -f docker-compose.prod.yml"
DOCKER_HUB_USER="samwelmagaiwa"

# ── Helpers ───────────────────────────────────────────────────────────────────
log()  { echo "  $*"; }
ok()   { echo "✓ $*"; }
err()  { echo "✗ $*" >&2; exit 1; }
step() { echo; echo "── $* ──────────────────────────────────────────────"; }

remote() { ssh "$SSH_HOST" "$@"; }

# ── release ───────────────────────────────────────────────────────────────────
cmd_release() {
  step "Release: build and push to Docker Hub"

  log "Logging in to Docker Hub..."
  docker login -u "$DOCKER_HUB_USER"

  log "Building all custom images in parallel..."
  docker compose build --parallel \
    --build-arg BUILDKIT_INLINE_CACHE=1

  log "Pushing web, api, ohif, inference to Docker Hub..."
  docker compose push web api ohif inference

  ok "Images pushed — tags: web-latest, api-latest, ohif-latest, inference-latest"
}

# ── deploy ────────────────────────────────────────────────────────────────────
cmd_deploy() {
  step "Deploy: first-time server setup"

  log "Checking SSH connection to $SSH_HOST..."
  remote "echo 'SSH OK'" || err "Cannot reach $SSH_HOST — check ~/.ssh/config"

  log "Checking secrets file on server..."
  if ! remote "test -f $SECRETS_FILE"; then
    err "Secrets file not found on server: $SECRETS_FILE
  Run: mkdir -p $REPO_DIR/env
       scp /path/to/secrets.env $SSH_HOST:$SECRETS_FILE
       chmod 600 $SECRETS_FILE"
  fi

  log "Logging Docker Hub in on server (Watchtower needs this)..."
  remote "docker login -u $DOCKER_HUB_USER"

  log "Pulling all images from Docker Hub..."
  remote "cd $REPO_DIR && $COMPOSE pull"

  log "Starting the stack..."
  remote "cd $REPO_DIR && $COMPOSE up -d"

  sleep 5
  cmd_status

  ok "Pilot server is live at http://pacs.mloganzila.or.tz"
}

# ── update ────────────────────────────────────────────────────────────────────
cmd_update() {
  step "Update: rolling container restart with latest images"

  # Prefer HTTP trigger (matches GitHub Actions flow); fall back to SSH pull
  if [[ -n "${WATCHTOWER_TOKEN:-}" ]]; then
    DEPLOY_URL="${DEPLOY_SERVER_URL:-http://197.250.15.164:8888}"
    log "Triggering Watchtower HTTP API at $DEPLOY_URL..."
    curl --fail --silent --show-error \
      --request POST \
      --header "Authorization: Bearer $WATCHTOWER_TOKEN" \
      "$DEPLOY_URL/watchtower/v1/update"
    ok "Watchtower update triggered — containers will restart with new images"
  else
    log "WATCHTOWER_TOKEN not set — falling back to SSH pull + restart..."
    remote "cd $REPO_DIR && $COMPOSE pull --quiet"
    remote "cd $REPO_DIR && $COMPOSE up -d --remove-orphans"
    ok "Stack updated via SSH"
  fi

  # Always prune dangling images left by the new pull
  cmd_cleanup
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
  update)  cmd_update ;;
  cleanup) cmd_cleanup ;;
  status)  cmd_status ;;
  logs)    cmd_logs "$@" ;;
  help|*)
    cat <<EOF
Usage: $0 <command> [options]

Commands:
  release          Build custom images and push to Docker Hub
  deploy           First-time setup on the pilot server
  update           Pull latest images, restart containers, prune old images
  cleanup          Check for dangling images and remove them
  status           Show live container status on the server
  logs [service]   Tail logs (all services, or one — e.g. logs api)

Environment variables (for 'update' via HTTP):
  WATCHTOWER_TOKEN    Token matching the GitHub Secret
  DEPLOY_SERVER_URL   Server base URL (default: http://197.250.15.164:8888)

Examples:
  ./scripts/deploy.sh release
  ./scripts/deploy.sh deploy
  WATCHTOWER_TOKEN=abc123 ./scripts/deploy.sh update
  ./scripts/deploy.sh logs api
EOF
    exit 1
    ;;
esac
