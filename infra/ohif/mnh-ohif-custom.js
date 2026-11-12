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

  /* ── boot ── */
  function boot() {
    waitForToolbar(inject);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
