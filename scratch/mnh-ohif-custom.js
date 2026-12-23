// MNH Mloganzila PACS — OHIF Viewer Custom Runtime Enhancements
(function () {
  'use strict';

  var LOGO_SRC = '/assets/mnh-logo.png';
  var LOGO_ALT = 'MNH Mloganzila';

  function applyCustomBranding() {
    // 1. Target the top-left logo container in OHIF header
    var worklistBtn = document.querySelector('[data-cy="return-to-work-list"]');
    if (worklistBtn) {
      var logoContainer = worklistBtn.querySelector('.ml-1') || worklistBtn;
      var existingSvg = logoContainer.querySelector('svg');
      if (existingSvg) {
        existingSvg.style.display = 'none';
        existingSvg.style.visibility = 'hidden';
      }

      var existingImg = logoContainer.querySelector('img.mnh-header-logo');
      if (!existingImg) {
        var img = document.createElement('img');
        img.className = 'mnh-header-logo';
        img.src = LOGO_SRC;
        img.alt = LOGO_ALT;
        img.style.cssText = 'height:38px;max-height:38px;width:auto;object-fit:contain;background:transparent;display:block;margin:0 auto;';
        logoContainer.appendChild(img);
      }
    }

    // 2. Hide any other Open Health text / SVGs in the page
    var ohifSvgs = document.querySelectorAll('svg#toolbar-branding-open-health-imaging-foundation, [id*="open-health"]');
    ohifSvgs.forEach(function (svg) {
      svg.style.display = 'none';
    });

    // 3. Ensure dropdown menu items have their labels visible below icons
    var menuItems = document.querySelectorAll('div[role="menuitem"]');
    menuItems.forEach(function (item) {
      // Ensure layout is column (icon on top, label below)
      item.style.flexDirection = 'column';
      item.style.alignItems = 'center';
      item.style.justifyContent = 'center';

      var svg = item.querySelector('svg');
      if (svg) {
        svg.style.width = '24px';
        svg.style.height = '24px';
        svg.style.minWidth = '24px';
        svg.style.minHeight = '24px';
        svg.style.marginBottom = '4px';
      }

      var label = item.querySelector('span');
      if (label) {
        label.style.fontSize = '10px';
        label.style.fontWeight = '600';
        label.style.lineHeight = '1.1';
        label.style.textAlign = 'center';
        label.style.whiteSpace = 'nowrap';
      }
    });
  }

  // Run on initial load
  if (document.readyState !== 'loading') {
    applyCustomBranding();
  } else {
    document.addEventListener('DOMContentLoaded', applyCustomBranding);
  }

  // Observe DOM additions (React renders asynchronously)
  var observer = new MutationObserver(function () {
    applyCustomBranding();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // Polling backups for smooth rendering
  setInterval(applyCustomBranding, 500);
})();
