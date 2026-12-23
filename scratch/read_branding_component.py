with open(r'd:\Projects\mri-platform\scratch\ohif_app.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

pos = 4637527
print(text[pos-400:pos+600])
