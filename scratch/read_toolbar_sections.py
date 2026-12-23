with open(r'd:\Projects\mri-platform\scratch\89.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

pos = 443115
print(text[pos-100:pos+1000])
