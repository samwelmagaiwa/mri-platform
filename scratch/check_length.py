with open(r'd:\Projects\mri-platform\scratch\89.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

import re
matches = [m.start() for m in re.finditer(r"id:\s*['\"]Length['\"]", text)]
print('id: Length matches:', len(matches))
for i, m in enumerate(matches[:3]):
    print(f'Match {i+1} at {m}:')
    print(text[max(0, m-100):m+400])
    print('='*50)
