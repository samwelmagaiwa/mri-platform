with open(r'd:\Projects\mri-platform\scratch\ohif_app.js', 'r', encoding='utf-8', errors='ignore') as f:
    text = f.read()

pos = 4637527
svg_end = text.find('/* export default */ const Sources_OHIFLogo', pos)
print('svg_end:', svg_end)
print(text[svg_end-200:svg_end+200])
