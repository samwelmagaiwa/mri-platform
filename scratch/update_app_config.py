with open(r'd:\Projects\mri-platform\scratch\app-config.js', 'r', encoding='utf-8') as f:
    content = f.read()

white_labeling_code = """
  // ── Institutional White Labeling (Muhimbili Mloganzila) ─────────────────────
  whiteLabeling: {
    createLogoComponentFn: function (React, props) {
      return React.createElement('img', {
        src: '/assets/mnh-logo.png',
        alt: 'Muhimbili National Hospital - Mloganzila',
        className: 'mnh-header-logo',
        style: {
          height: '38px',
          width: 'auto',
          maxHeight: '38px',
          objectFit: 'contain',
          background: 'transparent',
          display: 'block',
        },
      });
    },
  },
"""

# Insert right after "showStudyList: false,"
target = "showStudyList: false,"
if target in content and "whiteLabeling:" not in content:
    content = content.replace(target, target + "\n" + white_labeling_code)
    with open(r'd:\Projects\mri-platform\scratch\app-config.js', 'w', encoding='utf-8') as f:
        f.write(content)
    print("Successfully added whiteLabeling to app-config.js")
else:
    print("Already present or target not found")
