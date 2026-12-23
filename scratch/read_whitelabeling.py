with open(r'd:\Projects\mri-platform\scratch\ohif_app.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

pos = text.find('WhiteLabeling?.createLogoComponentFn')
print(text[pos-400:pos+300])
