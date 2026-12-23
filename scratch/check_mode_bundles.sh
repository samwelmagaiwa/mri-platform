#!/bin/sh
for f in /usr/share/nginx/html/4556.bundle.*.js.gz /usr/share/nginx/html/4683.bundle.*.js.gz /usr/share/nginx/html/7499.bundle.*.js.gz /usr/share/nginx/html/9290.bundle.*.js.gz /usr/share/nginx/html/9437.bundle.*.js.gz; do
  echo "=== $f ==="
  gunzip -c "$f" 2>/dev/null | grep -o 'id: *"[^"]*"' | head -5
done
