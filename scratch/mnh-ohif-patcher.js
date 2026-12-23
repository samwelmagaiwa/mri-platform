// MNH Mloganzila PACS — OHIF Viewer Runtime DOM Patcher
// Runs as soon as the DOM is available; uses MutationObserver to intercept
// dynamically rendered React content.
(function () {
  'use strict';

  var MNH_LOGO_SRC = '/assets/mnh-logo.png';
  var MNH_LOGO_ALT = 'MNH Mloganzila';

  function patchLogo() {
    // 1. Replace ohif-logo.svg <img> with MNH logo
    var ohifImgs = document.querySelectorAll('img[src*="ohif-logo"]');
    ohifImgs.forEach(function (img) {
      img.src = MNH_LOGO_SRC;
      img.alt = MNH_LOGO_ALT;
      img.style.cssText = 'width:52px;height:52px;object-fit:contain;background:transparent;display:block;margin:0 auto;';
      img.setAttribute('data-mnh-patched', '1');
    });

    // 2. Hide "Open Health Imaging Foundation" and "Open Health" text
    var allElements = document.querySelectorAll('p, span, div, a');
    allElements.forEach(function (el) {
      var text = el.childNodes.length === 1 && el.childNodes[0].nodeType === 3
        ? el.textContent.trim()
        : '';
      if (
        text === 'Open Health' ||
        text === 'Imaging Foundation' ||
        text === 'Open Health Imaging Foundation' ||
        text.startsWith('Open Health')
      ) {
        el.style.display = 'none';
        el.setAttribute('data-mnh-hidden', '1');
      }
    });

    // 3. Fix toolbar dropdown layout — make it a horizontal grid
    // Find dropdown containers: flex-col lists that contain multiple toolbar buttons
    var dropdownCandidates = document.querySelectorAll('div');
    dropdownCandidates.forEach(function (div) {
      // Look for divs that are flex-column with 5+ direct button children (annotation list)
      var directButtons = Array.from(div.children).filter(function (c) {
        return c.tagName === 'BUTTON';
      });
      if (directButtons.length >= 4 && div.getBoundingClientRect().width < 200) {
        var style = window.getComputedStyle(div);
        if (style.flexDirection === 'column') {
          div.style.cssText += ';display:flex!important;flex-direction:row!important;flex-wrap:wrap!important;min-width:300px!important;max-width:420px!important;padding:8px!important;gap:6px!important;';
          div.setAttribute('data-mnh-toolbar-patched', '1');
          directButtons.forEach(function (btn) {
            btn.style.cssText += ';flex-direction:column!important;align-items:center!important;justify-content:flex-start!important;width:68px!important;min-height:70px!important;height:auto!important;padding:8px 4px 6px!important;border-radius:6px!important;gap:4px!important;';
            // Make SVG icons show prominently
            var svgs = btn.querySelectorAll('svg');
            svgs.forEach(function (svg) {
              svg.style.cssText += ';width:22px!important;height:22px!important;flex-shrink:0!important;';
            });
            // Make text labels readable
            var spans = btn.querySelectorAll('span');
            spans.forEach(function (span) {
              if (!span.querySelector('svg') && span.textContent.trim()) {
                span.style.cssText += ';display:block!important;font-size:0.6rem!important;text-align:center!important;line-height:1.2!important;white-space:normal!important;max-width:60px!important;';
              }
            });
          });
        }
      }
    });
  }

  // Run immediately
  if (document.readyState !== 'loading') {
    patchLogo();
  } else {
    document.addEventListener('DOMContentLoaded', patchLogo);
  }

  // Also watch for React DOM updates
  var observer = new MutationObserver(function (mutations) {
    var shouldPatch = mutations.some(function (m) {
      return m.addedNodes.length > 0;
    });
    if (shouldPatch) {
      patchLogo();
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // Also run after a delay to catch any late-rendered content
  setTimeout(patchLogo, 1000);
  setTimeout(patchLogo, 3000);
})();
