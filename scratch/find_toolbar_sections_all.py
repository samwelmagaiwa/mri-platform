with open(r'd:\Projects\mri-platform\scratch\89.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

import re
matches = [m.start() for m in re.finditer(r"toolbarSections", text)]
print('toolbarSections matches:', len(matches))
for i, m in enumerate(matches):
    print(f'Match {i+1} at {m}:')
    print(text[max(0, m-80):m+160])
    print('-'*50)
