#!/bin/sh
# Search for "Open Health" text in all JS files in OHIF nginx dir
DIR=/usr/share/nginx/html
for f in $DIR/*.js; do
  c=$(grep -c 'Open Health' "$f" 2>/dev/null)
  if [ "${c:-0}" -gt 0 ]; then
    echo "$c $f"
  fi
done
