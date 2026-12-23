with open(r'd:\Projects\mri-platform\scratch\ohif_app.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

import re
# find ohif.toolButton implementation
matches = [m.start() for m in re.finditer(r"toolButton", text)]
print('toolButton matches in ohif_app.js:', len(matches))
for m in matches[:3]:
    print(text[max(0, m-100):m+300])
    print('='*50)
