with open(r'd:\Projects\mri-platform\scratch\ohif_app.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

import re
matches = [m.start() for m in re.finditer(r"function ToolButton|const ToolButton", text)]
print('ToolButton matches:', len(matches))
for m in matches:
    print(text[max(0, m-50):m+500])
    print('='*50)
