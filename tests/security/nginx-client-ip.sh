#!/usr/bin/env bash
# Which client address does the edge nginx record and pass on? Runs the nginx service of docker-compose.yml
# (real nginx.conf, real 40-trusted-proxy.sh, both networks) in front of a stub backend.
# Needs Docker with Compose 2.24+. Usage: bash tests/security/nginx-client-ip.sh
set -euo pipefail

cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1   # Git Bash on Windows must not rewrite container paths

# Values docker-compose.yml insists on; nothing that uses them is started.
export ORTHANC_PASSWORD=test ORTHANC_DB_PASSWORD=test ORTHANC_WEBHOOK_SECRET=test \
  GRAFANA_ADMIN_PASSWORD=test POSTGRES_PASSWORD=test JWT_SECRET=test
export NGINX_TRUSTED_PROXY=

WORKSTATION=192.168.231.50   # fixed in the compose overlay
GATEWAY=192.168.231.1        # the Docker host, as the nginx container sees it
FORGED=203.0.113.9           # documentation address: never a real peer
OTHER=10.20.30.40

compose() { docker compose -p mri-clientip-test -f docker-compose.yml -f tests/security/nginx-client-ip.compose.yml "$@"; }
cleanup() { compose down --remove-orphans --timeout 1 >/dev/null 2>&1 || true; }
trap cleanup EXIT

failures=0
pass() { echo "ok    $1"; }
fail() { echo "FAIL  $1"; echo "      $2"; failures=$((failures + 1)); }
check() { # description, expected substring, actual
  if [[ "$3" == *"$2"* ]]; then pass "$1"; else fail "$1" "expected: $2 | got: $3"; fi
}

# Every header a client might use to claim another address, host or path.
CLAIMS=(-H "X-Forwarded-For: $FORGED" -H "X-Real-IP: $FORGED" -H "Forwarded: for=$FORGED"
  -H "X-Forwarded-Host: forged.example" -H "X-Forwarded-Port: 1" -H "X-Forwarded-Prefix: /forged"
  -H "X-Forwarded-Ssl: on")

from_workstation() { compose exec -T client curl -s -m 10 "$@"; }

start_nginx() { # value of NGINX_TRUSTED_PROXY
  NGINX_TRUSTED_PROXY="$1" compose up -d --no-deps --force-recreate nginx >/dev/null 2>&1
  for _ in $(seq 1 30); do
    if [[ "$(from_workstation http://nginx/health || true)" == *real-ip=* ]]; then return 0; fi
    sleep 1
  done
  echo "nginx did not answer"; compose logs nginx; exit 1
}

cleanup
compose up -d --no-deps stub client >/dev/null 2>&1
start_nginx ""

check "trusts the Docker host only, by default" \
  "client addresses are accepted from $GATEWAY only" "$(compose logs nginx 2>&1)"

# ── A workstation connecting directly cannot choose its recorded address ────
expected="real-ip=$WORKSTATION|xff=$WORKSTATION|forwarded=|host=|port=|prefix=|ssl=|"
for path in /api/v1/studies /api/v1/auth/login /api/v1/downloads/t /api/v1/burn-agent/jobs /health \
  /grafana/ / /ohif/ /assets/a.png /x.css /a.bundle.js /app-config.js /main-AAAAAAAA.js; do
  check "workstation, $path" "$expected" "$(from_workstation "${CLAIMS[@]}" "http://nginx$path")"
done

check "monitoring sign-in check receives the workstation's address" \
  "/api/v1/internal/monitoring-access real-ip=$WORKSTATION|xff=$WORKSTATION|forwarded=-|" \
  "$(compose logs --no-log-prefix stub 2>&1 | grep monitoring-access | tail -1)"

check "nginx access log records the workstation" \
  "$WORKSTATION - " \
  "$(compose logs --no-log-prefix nginx 2>&1 | grep '"GET /api/v1/studies ' | tail -1)"

# ── Nor reset its login rate limit by claiming a new address each time ──────
limited=0
for i in $(seq 1 10); do
  code=$(from_workstation -o /dev/null -w '%{http_code}' -H "X-Forwarded-For: 198.51.100.$i" http://nginx/api/v1/auth/login)
  if [[ "$code" == 429 ]]; then limited=$((limited + 1)); fi
done
if ((limited > 0)); then pass "login limit follows the real address ($limited of 10 refused)"
else fail "login limit follows the real address" "no 429 in 10 attempts"; fi

# ── Behind the proxy on the Docker host (aaPanel): its last entry counts ────
port=$(compose port nginx 80 | sed 's/.*://')
from_host() { curl -s -m 10 "$@" "http://127.0.0.1:$port/api/v1/studies"; }

check "proxy on the Docker host is believed" \
  "real-ip=$OTHER|xff=$OTHER|" "$(from_host -H "X-Forwarded-For: $OTHER")"
check "only the entry that proxy appended counts" \
  "real-ip=$OTHER|xff=$OTHER|" "$(from_host -H "X-Forwarded-For: $FORGED, $OTHER")"
check "an appended private address is not skipped" \
  "real-ip=$WORKSTATION|xff=$WORKSTATION|" "$(from_host -H "X-Forwarded-For: $FORGED, $WORKSTATION")"

# ── NGINX_TRUSTED_PROXY names a proxy elsewhere ─────────────────────────────
start_nginx "$WORKSTATION"
check "a named proxy is believed" \
  "real-ip=$OTHER|xff=$OTHER|" "$(from_workstation -H "X-Forwarded-For: $OTHER" http://nginx/api/v1/studies)"
if [[ "$(from_host -H "X-Forwarded-For: $FORGED")" != *"$FORGED"* ]]; then pass "and then the Docker host is not"
else fail "and then the Docker host is not" "the header from the host was believed"; fi

for bad in 192.168.0.0/16 proxy.example "$WORKSTATION 10.0.0.1"; do
  if output=$(compose run --rm --no-deps -T -e NGINX_TRUSTED_PROXY="$bad" nginx nginx -t 2>&1); then
    fail "refuses to start with '$bad'" "nginx started"
  else
    check "refuses to start with '$bad'" "must be a single IPv4 address" "$output"
  fi
done

# The entrypoint skips a script that is not executable, and then no proxy is trusted.
check "40-trusted-proxy.sh is executable in git" "100755" "$(git ls-files -s infra/nginx/40-trusted-proxy.sh)"

echo
if ((failures)); then echo "$failures check(s) failed"; exit 1; fi
echo "all checks passed"
