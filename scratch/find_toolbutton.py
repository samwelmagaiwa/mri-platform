with open(r'd:\Projects\mri-platform\scratch\89.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

import re
matches = [m.start() for m in re.finditer(r"ohif\.toolButton", text)]
print('in 89.js:', len(matches))
for m in matches[:3]:
    print(text[max(0, m-50):m+200])
    print('='*50)

with open(r'd:\Projects\mri-platform\scratch\ohif_app.js', 'r', encoding='utf-8', errors='ignore') as f:
    text2 = f.read()

matches2 = [m.start() for m in re.finditer(r"ohif\.toolButton", text2)]
print('in ohif_app.js:', len(matches2))
for m in matches2[:3]:
    print(text2[max(0, m-50):m+200])
    print('='*50)
