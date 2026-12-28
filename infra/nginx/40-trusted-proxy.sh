#!/bin/sh
# Writes the one address nginx may take a client address (X-Forwarded-For) from: the reverse proxy
# directly in front of this container. The nginx image runs this from /docker-entrypoint.d before
# nginx starts; nginx.conf includes the result.
#
# NGINX_TRUSTED_PROXY  IPv4 address of that proxy. Empty (the default) means the Docker host, where
#                      aaPanel's nginx runs, which this container sees as its default gateway.
set -eu

conf=/etc/nginx/conf.d/trusted-proxy.conf
proxy="${NGINX_TRUSTED_PROXY:-}"

if [ -z "$proxy" ]; then
    # /proc/net/route holds the default route's gateway as hex, last octet first.
    hex=$(awk '$2 == "00000000" && $8 == "00000000" { print $3; exit }' /proc/net/route)
    if [ -n "$hex" ]; then
        proxy=$(printf '%d.%d.%d.%d' \
            "0x$(echo "$hex" | cut -c7-8)" "0x$(echo "$hex" | cut -c5-6)" \
            "0x$(echo "$hex" | cut -c3-4)" "0x$(echo "$hex" | cut -c1-2)")
    fi
fi

if [ -z "$proxy" ]; then
    # Keep serving, but believe nobody: the connecting address is recorded as it is.
    echo "trusted-proxy: WARNING: no default gateway found, trusting no proxy" >&2
    rm -f "$conf"
    exit 0
fi

# One address only: with a range, any machine inside it could name the address that gets recorded.
if ! printf '%s' "$proxy" | grep -Eqx '([0-9]{1,3}\.){3}[0-9]{1,3}'; then
    echo "trusted-proxy: ERROR: NGINX_TRUSTED_PROXY must be a single IPv4 address, not a name or range" >&2
    exit 1
fi

echo "set_real_ip_from $proxy;" > "$conf"
echo "trusted-proxy: client addresses are accepted from $proxy only"
