/**
 * MNH OHIF – Inline Measurement Tools
 * Moves the 9 measurement tools OUT of the dropdown and INTO the toolbar row
 * as permanent inline buttons, right next to Zoom, Pan, etc.
 */
(function () {
  'use strict';

  var injected = false;
  var observer = null;

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }

  /* ── wait for OHIF toolbar ── */
  function waitForToolbar(cb) {
    function check() {
      var el = qs('[data-cy="MeasurementTools-split-button-secondary"]') ||
               qs('[data-cy="MeasurementTools"]');
      if (el) { cb(el); return true; }
      return false;
    }
    if (check()) return;
    observer = new MutationObserver(function () {
      if (!injected && check()) { observer.disconnect(); observer = null; }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    // also try at intervals
    [1000, 2000, 3500, 6000].forEach(function (ms) {
      setTimeout(function () { if (!injected) check(); }, ms);
    });
  }

  /* ── clone SVG icon from dropdown item ── */
  function cloneIcon(itemEl) {
    var svg = itemEl.querySelector('svg');
    if (svg) {
      var c = svg.cloneNode(true);
      c.removeAttribute('class');
      c.style.cssText = 'width:20px;height:20px;display:block;flex-shrink:0;';
      return c;
    }
    var img = itemEl.querySelector('img');
    if (img) {
      var i = document.createElement('img');
      i.src = img.src; i.alt = '';
      i.style.cssText = 'width:20px;height:20px;display:block;';
      return i;
    }
    return null;
  }

  /* ── extract label text ── */
  function getLabel(itemEl) {
    var candidates = qsa('span, p, [class*="label"], [class*="Label"]', itemEl);
    for (var i = 0; i < candidates.length; i++) {
      var t = candidates[i].textContent.trim();
      if (t.length > 1 && t.length < 30) return t;
    }
    return itemEl.textContent.trim().replace(/\s+/g, ' ').substring(0, 20);
  }

  /* ── build one inline toolbar button ── */
  function makeBtn(label, icon, onClick) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.title = label;
    btn.setAttribute('data-mnh-tool', label);
    btn.style.cssText = [
      'display:inline-flex',
      'flex-direction:column',
      'align-items:center',
      'justify-content:center',
      'gap:2px',
      'padding:3px 4px',
      'margin:0 1px',
      'background:transparent',
      'border:1px solid transparent',
      'border-radius:6px',
      'cursor:pointer',
      'color:#94a3b8',
      'min-width:48px',
      'height:44px',
      'font-family:inherit',
      'transition:background 0.12s,border-color 0.12s,color 0.12s',
      'vertical-align:top',
    ].join(';');

    btn.addEventListener('mouseenter', function () {
      if (!btn.dataset.active) {
        btn.style.background = 'rgba(96,165,250,0.12)';
        btn.style.color = '#60a5fa';
        btn.style.borderColor = 'rgba(96,165,250,0.3)';
      }
    });
    btn.addEventListener('mouseleave', function () {
      if (!btn.dataset.active) {
        btn.style.background = 'transparent';
        btn.style.color = '#94a3b8';
        btn.style.borderColor = 'transparent';
      }
    });

    if (icon) btn.appendChild(icon);

    var lbl = document.createElement('span');
    lbl.textContent = label;
    lbl.style.cssText = [
      'font-size:9px',
      'font-weight:600',
      'line-height:1.1',
      'color:inherit',
      'white-space:normal',
      'word-break:break-word',
      'text-align:center',
      'max-width:46px',
      'pointer-events:none',
    ].join(';');
    btn.appendChild(lbl);

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      /* clear all active states */
      qsa('[data-mnh-tool]').forEach(function (b) {
        delete b.dataset.active;
        b.style.background = 'transparent';
        b.style.color = '#94a3b8';
        b.style.borderColor = 'transparent';
      });
      /* set this one active */
      btn.dataset.active = '1';
      btn.style.background = 'rgba(96,165,250,0.22)';
      btn.style.color = '#60a5fa';
      btn.style.borderColor = 'rgba(96,165,250,0.5)';
      onClick();
    });

    return btn;
  }

  /* ── activate a tool via OHIF commandsManager (most reliable) ── */
  function activateTool(toolName) {
    /* Method 1: OHIF commandsManager */
    try {
      var cm = window.commandsManager || (window.ohifApp && window.ohifApp.commandsManager);
      if (cm) {
        cm.runCommand('setToolActive', { toolName: toolName });
        return;
      }
    } catch (e) {}

    /* Method 2: re-open dropdown and click matching item */
    clickDropdownItem(toolName);
  }

  /* ── click a dropdown item by label match ── */
  function clickDropdownItem(label) {
    /* Open the chevron */
    var chevron = qs('[data-cy="MeasurementTools-split-button-secondary"]');
    var primary  = qs('[data-cy="MeasurementTools"] button');
    var trigger  = chevron || primary;
    if (!trigger) return;

    trigger.click();
    setTimeout(function () {
      var menu = qs('div[role="menu"]');
      if (!menu) return;
      var items = qsa('[role="menuitem"]', menu);
      var key = label.substring(0, 5).toLowerCase();
      for (var i = 0; i < items.length; i++) {
        var t = items[i].textContent.trim().toLowerCase();
        if (t.indexOf(key) !== -1) { items[i].click(); return; }
      }
      /* fallback: click first */
      if (items[0]) items[0].click();
    }, 180);
  }

  /* ── main: open dropdown, harvest, inject into toolbar ── */
  function inject(splitBtnWrapper) {
    if (injected) return;

    /* The parent of splitBtnWrapper is the toolbar flex row */
    var toolbarRow = splitBtnWrapper.parentElement;
    if (!toolbarRow) return;

    /* Open the chevron to get dropdown items */
    var chevron = qs('[data-cy="MeasurementTools-split-button-secondary"]') ||
                  splitBtnWrapper.querySelector('button:last-child');
    if (!chevron) return;

    chevron.click();

    setTimeout(function () {
      var menu = qs('div[role="menu"]');
      if (!menu) {
        console.warn('[MNH] dropdown not found after click – retrying');
        setTimeout(function () {
          chevron.click();
          setTimeout(function () { harvestAndPlace(splitBtnWrapper, toolbarRow); }, 300);
        }, 500);
        return;
      }
      harvestAndPlace(splitBtnWrapper, toolbarRow, menu);
    }, 300);
  }

  function harvestAndPlace(splitBtnWrapper, toolbarRow, menu) {
    menu = menu || qs('div[role="menu"]');
    if (!menu) { console.warn('[MNH] menu still not found'); return; }

    var items = qsa('[role="menuitem"]', menu);
    if (items.length === 0) { console.warn('[MNH] no items in menu'); return; }

    console.log('[MNH] harvesting', items.length, 'tools');

    /* ── OHIF tool name map (label → Cornerstone toolName) ── */
    var toolMap = {
      'length':        'Length',
      'bidirectional': 'Bidirectional',
      'annotation':    'ArrowAnnotate',
      'ellipse':       'EllipticalROI',
      'rectangle':     'RectangleROI',
      'circle':        'CircleROI',
      'freehand':      'PlanarFreehandROI',
      'spline':        'SplineROI',
      'livewire':      'LivewireContour',
    };

    /* Build a wrapper that sits INLINE in the toolbar flex row */
    var container = document.createElement('div');
    container.id  = 'mnh-inline-tools';
    container.style.cssText = [
      'display:inline-flex',
      'flex-direction:row',
      'align-items:center',
      'flex-wrap:nowrap',
      'gap:0',
      'padding:0',
      'margin:0',
      'height:100%',
    ].join(';');

    items.forEach(function (item) {
      var label  = getLabel(item);
      var icon   = cloneIcon(item);
      var key    = label.toLowerCase().replace(/[\s\-]/g, '').substring(0, 8);
      var toolName = toolMap[key] || label;

      /* find closest match in map */
      Object.keys(toolMap).forEach(function (k) {
        if (label.toLowerCase().indexOf(k) !== -1) toolName = toolMap[k];
      });

      var btn = makeBtn(label, icon, function () { activateTool(toolName); });
      container.appendChild(btn);
    });

    /* Close the dropdown */
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.body.click();

    setTimeout(function () {
      /* Insert the container RIGHT AFTER the split-button wrapper in the toolbar row */
      var nextSibling = splitBtnWrapper.nextSibling;
      if (nextSibling) {
        toolbarRow.insertBefore(container, nextSibling);
      } else {
        toolbarRow.appendChild(container);
      }

      /* Hide the original split-button (both primary + chevron) */
      splitBtnWrapper.style.display = 'none';

      injected = true;
      console.log('[MNH] ✓', items.length, 'tools injected into toolbar row');
    }, 120);
  }

  /* ── Settings / header dropdown: restore normal row layout ── */
  /* Both the measurement tools menu and the settings gear menu are
     div[role="menu"][data-radix-menu-content] — CSS alone can't tell them apart.
     Distinguish by item count: settings has ≤ 3 items; measurement tools has ≥ 5. */
  function fixSettingsDropdown() {
    var menus = document.querySelectorAll('div[role="menu"][data-radix-menu-content]');
    menus.forEach(function (menu) {
      var items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
      if (items.length === 0 || items.length > 3) return; // measurement tools – leave alone

      /* Inline !important overrides any stylesheet rule */
      function sp(el, prop, val) { el.style.setProperty(prop, val, 'important'); }

      sp(menu, 'display', 'block');
      sp(menu, 'flex-direction', 'column');
      sp(menu, 'width', 'auto');
      sp(menu, 'min-width', '180px');
      sp(menu, 'max-width', '280px');
      sp(menu, 'padding', '4px 0');
      sp(menu, 'overflow', 'visible');

      items.forEach(function (item) {
        sp(item, 'display', 'flex');
        sp(item, 'flex-direction', 'row');
        sp(item, 'align-items', 'center');
        sp(item, 'width', 'auto');
        sp(item, 'min-width', '160px');
        sp(item, 'max-width', 'none');
        sp(item, 'height', 'auto');
        sp(item, 'min-height', '36px');
        sp(item, 'padding', '8px 14px');
        sp(item, 'gap', '10px');
        sp(item, 'transform', 'none');
        sp(item, 'flex-shrink', 'unset');

        item.querySelectorAll('span, p').forEach(function (el) {
          sp(el, 'white-space', 'nowrap');
          sp(el, 'overflow', 'visible');
          sp(el, 'text-overflow', 'unset');
          sp(el, 'max-width', 'none');
          sp(el, 'font-size', '13px');
          sp(el, 'font-weight', '400');
          sp(el, 'display', 'inline');
          sp(el, 'line-height', '1.4');
        });
      });
    });
  }

  /* ── MNH About Modal Customizer ── */
  function getMnhAboutHtml() {
    return [
      '<div class="mnh-about-content" style="padding: 12px 18px 18px; font-family: inherit; color: #f8fafc; text-align: center; max-width: 480px; margin: 0 auto; box-sizing: border-box;">',
        '<div style="display: flex; justify-content: center; align-items: center; margin-bottom: 12px;">',
          '<div style="background: radial-gradient(circle, rgba(56,189,248,0.2) 0%, rgba(15,23,42,0) 70%); padding: 10px; border-radius: 50%;">',
            '<img src="/assets/mnh-logo.png" alt="Muhimbili National Hospital - Mloganzila" style="height: 62px; width: auto; object-fit: contain; filter: drop-shadow(0 4px 12px rgba(0,0,0,0.6)); display: block;" />',
          '</div>',
        '</div>',
        '<div style="font-size: 20px; font-weight: 700; color: #ffffff; letter-spacing: 0.3px; line-height: 1.25; margin-bottom: 3px;">',
          'Muhimbili National Hospital',
        '</div>',
        '<div style="font-size: 13px; font-weight: 600; color: #38bdf8; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 12px;">',
          'Mloganzila &bull; Radiology & Medical Imaging',
        '</div>',
        '<div style="display: inline-flex; align-items: center; gap: 8px; background: rgba(56,189,248,0.12); border: 1px solid rgba(56,189,248,0.35); border-radius: 9999px; padding: 4px 16px; font-size: 11px; font-weight: 600; color: #7dd3fc; margin-bottom: 16px;">',
          '<span>3D MRI/CT PACS & AI Platform</span>',
          '<span style="opacity: 0.5;">&bull;</span>',
          '<span style="color: #60a5fa;">v1.0.0 (MNH Edition)</span>',
        '</div>',
        '<div style="background: rgba(15, 23, 42, 0.85); border: 1px solid #1e293b; border-radius: 8px; padding: 12px 14px; margin-bottom: 16px; text-align: left; font-size: 12px; line-height: 1.6; box-sizing: border-box;">',
          '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 7px; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 5px;">',
            '<span style="color: #94a3b8;">Hospital Facility:</span>',
            '<span style="color: #f1f5f9; font-weight: 500;">MNH Mloganzila Campus</span>',
          '</div>',
          '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 7px; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 5px;">',
            '<span style="color: #94a3b8;">Department:</span>',
            '<span style="color: #f1f5f9; font-weight: 500;">Diagnostic & Interventional Radiology</span>',
          '</div>',
          '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 7px; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 5px;">',
            '<span style="color: #94a3b8;">Integrated PACS:</span>',
            '<span style="color: #38bdf8; font-weight: 500;">Orthanc DICOMweb Server</span>',
          '</div>',
          '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 7px; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 5px;">',
            '<span style="color: #94a3b8;">AI Inference Engine:</span>',
            '<span style="color: #a78bfa; font-weight: 500;">MONAI Deep Learning Suite</span>',
          '</div>',
          '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 7px; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 5px;">',
            '<span style="color: #94a3b8;">3D Engine:</span>',
            '<span style="color: #f1f5f9; font-weight: 500;">Cornerstone3D GPU Multiplanar</span>',
          '</div>',
          '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 7px; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 5px;">',
            '<span style="color: #94a3b8;">Location:</span>',
            '<span style="color: #f1f5f9; font-weight: 500;">Dar es Salaam, Tanzania</span>',
          '</div>',
          '<div style="display: flex; justify-content: space-between; align-items: center;">',
            '<span style="color: #94a3b8;">System Status:</span>',
            '<span style="color: #4ade80; font-weight: 600; display: inline-flex; align-items: center; gap: 5px;">',
              '<span style="width: 7px; height: 7px; background: #22c55e; border-radius: 50%; box-shadow: 0 0 8px #22c55e; display: inline-block;"></span> Operational & Active',
            '</span>',
          '</div>',
        '</div>',
        '<div style="border-top: 1px solid #1e293b; padding-top: 12px; display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: #64748b;">',
          '<div>',
            'ICT Support: <a href="mailto:pacs-support@mnh.go.tz" style="color: #60a5fa; text-decoration: none; font-weight: 500;">pacs-support@mnh.go.tz</a>',
          '</div>',
          '<div style="color: #94a3b8; font-weight: 500;">',
            '&copy; 2026 MNH Mloganzila',
          '</div>',
        '</div>',
      '</div>'
    ].join('');
  }

  function patchAboutModal() {
    try {
      // Look for the About modal dialog
      var ghLink = document.querySelector('a[href*="github.com/OHIF"], a[href*="github.com/ohif"]');
      var allHeaders = document.querySelectorAll('h1, h2, h3, h4, div, span, p');
      var targetHeader = null;

      for (var i = 0; i < allHeaders.length; i++) {
        var txt = (allHeaders[i].textContent || '').trim();
        if ((txt === 'About OHIF Viewer' || txt === 'About MNH 3D PACS Platform') && allHeaders[i].children.length === 0) {
          targetHeader = allHeaders[i];
          break;
        }
      }

      if (!ghLink && !targetHeader) return;

      // Find modal root
      var modalEl = null;
      if (targetHeader) {
        modalEl = targetHeader.closest('[role="dialog"], [class*="modal"], [class*="Dialog"], div[data-state="open"]');
        if (!modalEl) {
          var p = targetHeader.parentElement;
          while (p && p !== document.body && p !== document.documentElement) {
            if (p.querySelector('a[href*="github.com/OHIF"]') || p.getAttribute('role') === 'dialog' || (p.className && typeof p.className === 'string' && p.className.indexOf('modal') !== -1)) {
              modalEl = p;
              break;
            }
            p = p.parentElement;
          }
        }
      }
      if (!modalEl && ghLink) {
        modalEl = ghLink.closest('[role="dialog"], [class*="modal"], [class*="Dialog"], div[data-state="open"]');
        if (!modalEl) {
          var p2 = ghLink.parentElement;
          while (p2 && p2 !== document.body && p2 !== document.documentElement) {
            if (p2.getAttribute('role') === 'dialog' || (p2.className && typeof p2.className === 'string' && p2.className.indexOf('modal') !== -1)) {
              modalEl = p2;
              break;
            }
            p2 = p2.parentElement;
          }
        }
      }

      if (!modalEl) return;
      if (modalEl.getAttribute('data-mnh-patched') === '1') return;

      // Update header text
      if (targetHeader) {
        targetHeader.textContent = 'About MNH 3D PACS Platform';
      } else {
        var h = modalEl.querySelector('h1, h2, h3, h4, p, span');
        if (h && (h.textContent || '').indexOf('About') !== -1) {
          h.textContent = 'About MNH 3D PACS Platform';
        }
      }

      // Find body element
      var bodyEl = null;
      if (ghLink) {
        var cur = ghLink.parentElement;
        while (cur && cur.parentElement && cur.parentElement !== modalEl && cur.parentElement.getAttribute('role') !== 'dialog') {
          cur = cur.parentElement;
        }
        bodyEl = cur;
      }

      if (!bodyEl && modalEl.children.length >= 2) {
        bodyEl = modalEl.children[modalEl.children.length - 1];
      }

      if (!bodyEl) {
        bodyEl = modalEl;
      }

      modalEl.setAttribute('data-mnh-patched', '1');
      modalEl.style.minWidth = '460px';
      modalEl.style.maxWidth = '540px';

      bodyEl.innerHTML = getMnhAboutHtml();
      console.log('[MNH] ✓ About modal updated with Muhimbili National Hospital information');
    } catch (err) {
      console.warn('[MNH] error patching about modal:', err);
    }
  }

  /* ── W/L Preset toolbar buttons (#6) + Magnifier + Calibration (#9, #10) ── */
  var _extraToolsInjected = false;

  var WL_PRESETS = [
    { label: 'Soft Tis', w: 400,  l: 40,    title: 'Soft Tissue  W:400 L:40' },
    { label: 'Lung',     w: 1500, l: -600,  title: 'Lung  W:1500 L:-600' },
    { label: 'Liver',    w: 150,  l: 30,    title: 'Liver  W:150 L:30' },
    { label: 'Bone',     w: 2500, l: 480,   title: 'Bone  W:2500 L:480' },
    { label: 'Brain',    w: 80,   l: 40,    title: 'Brain  W:80 L:40' },
    { label: 'Abdomen',  w: 350,  l: 40,    title: 'Abdomen  W:350 L:40' },
  ];

  // Magnify and Calibration are already in OHIF's native "More Tools" panel — no need to duplicate

  function runCmd(name, opts) {
    try {
      var cm = window.commandsManager || (window.ohifApp && window.ohifApp.commandsManager);
      if (cm) { cm.runCommand(name, opts || {}); return true; }
    } catch (e) {}
    return false;
  }

  function makeSmallBtn(label, title, onClick) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.title = title;
    btn.setAttribute('data-mnh-extra', label);
    btn.style.cssText = [
      'display:inline-flex', 'flex-direction:column', 'align-items:center',
      'justify-content:center', 'gap:1px', 'padding:2px 5px', 'margin:0 1px',
      'background:transparent', 'border:1px solid transparent', 'border-radius:5px',
      'cursor:pointer', 'color:#94a3b8', 'min-width:44px', 'height:44px',
      'font-family:inherit', 'font-size:9px', 'font-weight:600', 'line-height:1.15',
      'white-space:normal', 'word-break:break-word', 'text-align:center',
      'transition:background 0.12s,border-color 0.12s,color 0.12s',
      'vertical-align:top',
    ].join(';');
    btn.textContent = label;
    btn.addEventListener('mouseenter', function () {
      btn.style.background = 'rgba(96,165,250,0.12)';
      btn.style.color = '#60a5fa';
      btn.style.borderColor = 'rgba(96,165,250,0.3)';
    });
    btn.addEventListener('mouseleave', function () {
      if (!btn.dataset.active) {
        btn.style.background = 'transparent';
        btn.style.color = '#94a3b8';
        btn.style.borderColor = 'transparent';
      }
    });
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  function injectExtraTools() {
    if (_extraToolsInjected) return;
    if (document.getElementById('mnh-wl-bar')) { _extraToolsInjected = true; return; }

    /* Floating W/L preset bar — fixed position just below the OHIF header.
       Fully independent of OHIF's React DOM structure. */
    var bar = document.createElement('div');
    bar.id = 'mnh-wl-bar';
    bar.style.cssText = [
      'position:fixed', 'top:112px', 'right:8px', 'z-index:9000',
      'display:flex', 'flex-direction:row', 'align-items:center', 'gap:2px',
      'background:rgba(15,23,42,0.92)', 'backdrop-filter:blur(4px)',
      'border:1px solid rgba(255,255,255,0.1)', 'border-radius:8px',
      'padding:3px 6px', 'box-shadow:0 2px 8px rgba(0,0,0,0.5)',
    ].join(';');

    var wlLabel = document.createElement('span');
    wlLabel.textContent = 'W/L';
    wlLabel.style.cssText = 'font-size:9px;font-weight:700;color:#64748b;padding:0 4px 0 2px;';
    bar.appendChild(wlLabel);

    WL_PRESETS.forEach(function (p) {
      var btn = makeSmallBtn(p.label, p.title, function () {
        runCmd('setWindowLevel', { windowWidth: p.w, windowCenter: p.l });
      });
      bar.appendChild(btn);
    });

    document.body.appendChild(bar);
    _extraToolsInjected = true;
    console.log('[MNH] ✓ W/L preset bar injected');
  }

  /* ── MNH About Overlay (opens directly when gear is clicked) ── */
  function openMnhAboutOverlay() {
    var existing = document.getElementById('mnh-about-overlay');
    if (existing) { existing.remove(); return; }

    var overlay = document.createElement('div');
    overlay.id = 'mnh-about-overlay';
    overlay.style.cssText = [
      'position:fixed', 'top:0', 'left:0', 'width:100%', 'height:100%',
      'z-index:999999', 'display:flex', 'align-items:center', 'justify-content:center',
      'background:rgba(0,0,0,0.65)', 'backdrop-filter:blur(3px)',
    ].join(';');

    var modal = document.createElement('div');
    modal.style.cssText = [
      'background:#0f172a', 'border:1px solid #1e293b', 'border-radius:12px',
      'min-width:460px', 'max-width:540px', 'width:90vw',
      'box-shadow:0 25px 60px rgba(0,0,0,0.9)', 'position:relative', 'overflow:hidden',
    ].join(';');

    var header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:16px 20px 0;';

    var title = document.createElement('span');
    title.textContent = 'About MNH 3D PACS Platform';
    title.style.cssText = 'font-size:16px;font-weight:600;color:#f1f5f9;font-family:inherit;';

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.innerHTML = '&#x2715;';
    closeBtn.style.cssText = [
      'background:rgba(255,255,255,0.08)', 'border:1px solid rgba(255,255,255,0.12)',
      'border-radius:6px', 'color:#94a3b8', 'cursor:pointer',
      'font-size:14px', 'width:28px', 'height:28px',
      'display:flex', 'align-items:center', 'justify-content:center',
      'transition:background 0.12s,color 0.12s',
    ].join(';');
    closeBtn.addEventListener('mouseenter', function () {
      closeBtn.style.background = 'rgba(248,113,113,0.18)';
      closeBtn.style.color = '#f87171';
    });
    closeBtn.addEventListener('mouseleave', function () {
      closeBtn.style.background = 'rgba(255,255,255,0.08)';
      closeBtn.style.color = '#94a3b8';
    });
    closeBtn.addEventListener('click', function () { overlay.remove(); });

    header.appendChild(title);
    header.appendChild(closeBtn);

    var body = document.createElement('div');
    body.innerHTML = getMnhAboutHtml();

    modal.appendChild(header);
    modal.appendChild(body);
    overlay.appendChild(modal);

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) overlay.remove();
    });
    document.addEventListener('keydown', function escHandler(e) {
      if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', escHandler); }
    });

    document.body.appendChild(overlay);
  }

  /* ── Wire gear/settings button to open About overlay directly ── */
  var _gearPatched = false;
  function patchGearButton() {
    if (_gearPatched) return;

    /* OHIF v3 settings button selectors — try in order */
    var gearBtn =
      document.querySelector('[data-cy="settings"]') ||
      document.querySelector('[aria-label*="settings" i][aria-haspopup]') ||
      document.querySelector('[aria-label*="preferences" i][aria-haspopup]');

    /* Fallback: rightmost aria-haspopup button in the top 80px of the page */
    if (!gearBtn) {
      var candidates = document.querySelectorAll('button[aria-haspopup], button[aria-haspopup="menu"]');
      var best = null, bestX = -1;
      for (var i = 0; i < candidates.length; i++) {
        var r = candidates[i].getBoundingClientRect();
        if (r.top < 80 && r.left > bestX) { bestX = r.left; best = candidates[i]; }
      }
      gearBtn = best;
    }

    if (!gearBtn) return;
    if (gearBtn.getAttribute('data-mnh-gear') === '1') { _gearPatched = true; return; }
    gearBtn.setAttribute('data-mnh-gear', '1');
    _gearPatched = true;

    /* Capture phase — fires before Radix's own listener, suppresses the dropdown */
    gearBtn.addEventListener('click', function (e) {
      e.stopImmediatePropagation();
      e.preventDefault();
      openMnhAboutOverlay();
    }, true);

    console.log('[MNH] ✓ gear button wired to About overlay');
  }

  /* ── boot ── */
  function boot() {
    waitForToolbar(inject);
    patchAboutModal();
    fixSettingsDropdown();
    patchGearButton();
    injectExtraTools();

    var bodyObs = new MutationObserver(function () {
      patchAboutModal();
      fixSettingsDropdown();
      patchGearButton();
      injectExtraTools();
    });
    bodyObs.observe(document.body, { childList: true, subtree: true });

    /* Poll for newly opened menus — catches menus that appear after the observer fires */
    setInterval(function () {
      patchAboutModal();
      fixSettingsDropdown();
      patchGearButton();
      injectExtraTools();
    }, 300);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
