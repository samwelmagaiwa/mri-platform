#!/bin/sh
for f in /usr/share/nginx/html/*.js.gz; do
  c=$(gunzip -c "$f" 2>/dev/null | grep -c "MeasurementTools" 2>/dev/null)
  if [ "${c:-0}" -gt 0 ]; then
    echo "$c $f"
  fi
done
