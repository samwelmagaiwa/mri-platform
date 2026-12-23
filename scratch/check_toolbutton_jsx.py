with open(r'd:\Projects\mri-platform\scratch\ohif_app.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

import re
matches = [m.start() for m in re.finditer(r"name:\s*['\"]ohif\.toolButton['\"]", text)]
print('ohif.toolButton registrations:', len(matches))
for m in matches:
    print(text[max(0, m-100):m+400])
    print('='*50)
