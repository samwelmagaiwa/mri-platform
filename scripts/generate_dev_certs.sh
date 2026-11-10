#!/usr/bin/env bash
# Generate self-signed TLS certificates for local development only.
# Production uses real certificates issued by the hospital's CA.

set -euo pipefail

CERTS_DIR="$(dirname "$0")/../infra/nginx/certs"
mkdir -p "$CERTS_DIR"

openssl req -x509 -nodes -newkey rsa:2048 \
  -keyout "$CERTS_DIR/server.key" \
  -out    "$CERTS_DIR/server.crt" \
  -days   365 \
  -subj   "/C=TZ/ST=Dar es Salaam/L=Dar es Salaam/O=MuhimbiliNH-Dev/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"

echo "Development certificates written to $CERTS_DIR"
echo "  server.crt"
echo "  server.key"
echo ""
echo "WARNING: These are self-signed development certs. DO NOT use in production."
