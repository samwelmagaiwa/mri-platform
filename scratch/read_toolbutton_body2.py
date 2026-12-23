with open(r'd:\Projects\mri-platform\scratch\ohif_app.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

pos = text.find('function ToolButton(props)')
print(text[pos+1200:pos+2500])
