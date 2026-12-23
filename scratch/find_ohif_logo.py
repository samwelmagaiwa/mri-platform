#!/usr/bin/env python3
"""Find ohif-logo context in the app bundle."""
import sys

with open('/tmp/app.js', 'rb') as f:
    content = f.read()

needle = b'ohif-logo'
pos = 0
count = 0
while True:
    idx = content.find(needle, pos)
    if idx == -1:
        break
    ctx = content[max(0, idx-200):idx+300]
    print(f"=== Match {count+1} at byte {idx} ===")
    print(ctx.decode('utf-8', errors='replace'))
    print()
    pos = idx + len(needle)
    count += 1
    if count >= 5:
        break

print(f"Total shown: {count}")
