#!/usr/bin/env bash
# Generate a self-signed TLS certificate for development and test servers.
# Production uses a real certificate issued by the hospital's CA.
#
# Usage: bash scripts/generate_dev_certs.sh [address ...]
#   Every address given (IP or host name) is added to the certificate, so browsers on other
#   PCs can open the platform by it, e.g.:
#     bash scripts/generate_dev_certs.sh 192.168.236.19
#     bash scripts/generate_dev_certs.sh 192.168.236.19 pacs-test.mnh.local
#   localhost and 127.0.0.1 are always included.

set -euo pipefail

CERTS_DIR="$(dirname "$0")/../infra/nginx/certs"
mkdir -p "$CERTS_DIR"
# Git Bash on Windows: hand openssl a Windows path (path conversion is switched off below).
if command -v cygpath >/dev/null 2>&1; then
  CERTS_DIR="$(cygpath -m "$CERTS_DIR")"
fi

SAN="DNS:localhost,IP:127.0.0.1"
CN="localhost"
for addr in "$@"; do
  if [[ "$addr" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
    SAN="$SAN,IP:$addr"
  elif [[ "$addr" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]]; then
    SAN="$SAN,DNS:$addr"
  else
    echo "Not an IP address or host name: $addr" >&2
    exit 1
  fi
  CN="$addr"   # the last address given becomes the certificate's common name
done

# MSYS_NO_PATHCONV: stops Git Bash on Windows rewriting "/C=TZ/..." into a file path.
MSYS_NO_PATHCONV=1 openssl req -x509 -nodes -newkey rsa:2048 \
  -keyout "$CERTS_DIR/server.key" \
  -out    "$CERTS_DIR/server.crt" \
  -days   365 \
  -subj   "/C=TZ/ST=Dar es Salaam/L=Dar es Salaam/O=MuhimbiliNH-Dev/CN=$CN" \
  -addext "subjectAltName=$SAN"

echo "Self-signed certificate written to $CERTS_DIR (server.crt, server.key)"
echo "  valid for: $SAN"
echo ""
echo "WARNING: self-signed: for development and testing only, never production."
