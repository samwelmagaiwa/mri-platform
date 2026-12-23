/**
 * OHIF v3 — MRI Platform, Muhimbili National Hospital
 *
 * Auth: Angular ViewerComponent writes the JWT to localStorage as
 *   'mri_viewer_token' before the iframe loads, and clears it on destroy.
 *   OHIF's own login (oidc) is disabled; all DICOMweb requests are
 *   JWT-gated by the Spring Boot proxy at /api/v1/dicomweb.
 *
 * Performance notes:
 *   useSharedArrayBuffer='AUTO' — enables progressive volume streaming
 *     when the browser allows cross-origin isolation (requires COOP/COEP
 *     headers on the Nginx /ohif/ location; see infra/nginx/nginx.conf).
 *   useNorm16Texture=true — 16-bit GPU textures for precise HU windowing;
 *     disable if deploying on machines with Mesa/Intel integrated graphics.
 *   maxNumRequests — raised to saturate hospital LAN bandwidth for 3D.
 */

window.config = {
  routerBasename: '/ohif',
  showStudyList: false,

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

  maxNumberOfWebWorkers: 4,

  // Required by OHIF v3: empty arrays = use the extensions/modes baked into the bundle
  extensions: [],
  modes: [],


  // ── GPU / rendering performance ─────────────────────────────────────────────
  // SAB is unavailable inside the Angular iframe (parent at :4200 has no COOP
  // headers, so crossOriginIsolated is false).  Force off to use the simpler
  // ArrayBuffer path and avoid the broken SAB-fallback volume loader.
  useSharedArrayBuffer: false,
  // 16-bit GPU textures require SAB for correct Cornerstone3D volume rendering.
  // Disabled to match the ArrayBuffer path above.
  useNorm16Texture: false,
  maxNumRequests: {
    interaction: 100,   // viewport interactions (scroll, W/L) — keep high
    thumbnail:   5,     // thumbnail strip — keep low to avoid starving viewport
    prefetch:    25,    // background prefetch — saturate LAN without blocking UI
  },

  // ── Study prefetcher ────────────────────────────────────────────────────────
  studyPrefetcher: {
    enabled: true,
    displaySetsCount: 2,          // prefetch 2 adjacent series automatically
    maxNumPrefetchRequests: 20,
    order: 'closest',             // prefetch slices nearest the current position
  },

  // ── Global UX ───────────────────────────────────────────────────────────────
  showLoadingIndicator: true,
  autoPlayCine: false,
  addWindowLevelActionMenu: true, // right-click W/L in context menu
  activateViewportBeforeInteraction: true,
  allowMultiSelectExport: true,
  showPatientInfo: 'visibleCollapsed',
  showErrorDetails: 'dev',
  groupEnabledModesFirst: true,
  investigationalUseDialog: { option: 'never' }, // suppress FDA banner in-hospital

  // ── DICOMweb data source ────────────────────────────────────────────────────
  dataSources: [
    {
      namespace: '@ohif/extension-default.dataSourcesModule.dicomweb',
      sourceName: 'mri',
      configuration: {
        name: 'MRI Platform DICOMweb',
        friendlyName: 'MNH DICOMweb',

        // All three roots point at the Spring Boot JWT proxy
        wadoUriRoot: '/api/v1/dicomweb',
        qidoRoot:    '/api/v1/dicomweb',
        wadoRoot:    '/api/v1/dicomweb',

        imageRendering:     'wadors',
        thumbnailRendering: 'wadors',

        // Do NOT lazy-load: the WADO-RS series metadata must arrive before the
        // viewport initialises so Cornerstone3D can read WindowCenter/Width from
        // the DICOM tags.  With lazy-load on, the viewport is created with a
        // computed default VOI (W≈254000) instead of the correct W:1500 L:-700.
        enableStudyLazyLoad: false,

        supportsFuzzyMatching: false,
        supportsWildcard:      false,
        supportsReject:        false,

        // Treat single-part responses as valid (Orthanc default behaviour)
        singlepart: 'bulkdata,video,pdf',

        // Explicitly bypass multi-stage progressive streaming for stack retrieval.
        // Setting $set: null causes immutability-helper to store null in imageRetrieveMetadataProvider for 'stack',
        // which makes StackViewport fall back to native loadImages (direct loadAndCacheImage) and fire STACK_NEW_IMAGE.
        stackRetrieveOptions: {
          $set: null,
        },

        requestOptions: {
          auth: function () {
            // Helper: return false when a JWT is expired (or unreadable)
            function isExpired(t) {
              try {
                return JSON.parse(atob(t.split('.')[1])).exp < Date.now() / 1000;
              } catch (e) { return true; }
            }

            // 1. URL search param — highest priority, store for reuse
            try {
              var urlParams = new URLSearchParams(window.location.search);
              var urlToken = urlParams.get('token');
              if (urlToken) {
                try { window.localStorage.setItem('mri_viewer_token', urlToken); } catch (e) {}
                return { Authorization: 'Bearer ' + urlToken };
              }
            } catch (e) {}

            // 2. Cookie — preferred over localStorage because Angular keeps it
            //    fresh on every token refresh (same domain, different port).
            var token;
            try {
              var m = document.cookie.match(/(?:^|;\s*)mri_viewer_token=([^;]+)/);
              if (m) {
                var t = decodeURIComponent(m[1]);
                if (!isExpired(t)) token = t;
              }
            } catch (e) {}

            // 3. localStorage — set once by ViewerComponent ngOnInit; can go stale
            //    if the Angular session outlives the initial OHIF page load.
            if (!token) {
              try {
                var ls = window.localStorage.getItem('mri_viewer_token');
                if (ls && !isExpired(ls)) token = ls;
              } catch (e) {}
            }

            // 4. sessionStorage fallback
            if (!token) {
              try {
                var ss = window.sessionStorage.getItem('mri_viewer_token');
                if (ss && !isExpired(ss)) token = ss;
              } catch (e) {}
            }

            return token ? { Authorization: 'Bearer ' + token } : {};
          },
        },
      },
    },
  ],

  defaultDataSourceName: 'mri',

  // ── Hotkeys (radiologist workflow) ─────────────────────────────────────────
  hotkeys: [
    // Window/level presets — standard radiology shortcuts
    { commandName: 'setWindowLevel', commandOptions: { windowWidth: 400, windowCenter: 40 },   label: 'W/L Soft Tissue', keys: ['1'] },
    { commandName: 'setWindowLevel', commandOptions: { windowWidth: 1500, windowCenter: -600 }, label: 'W/L Lung',        keys: ['2'] },
    { commandName: 'setWindowLevel', commandOptions: { windowWidth: 2500, windowCenter: 480 },  label: 'W/L Bone',        keys: ['3'] },
    { commandName: 'setWindowLevel', commandOptions: { windowWidth: 80,   windowCenter: 40 },   label: 'W/L Brain',       keys: ['4'] },
    { commandName: 'setWindowLevel', commandOptions: { windowWidth: 350,  windowCenter: 40 },   label: 'W/L Abdomen',     keys: ['5'] },

    // Navigation
    { commandName: 'flipViewportHorizontal', label: 'Flip H',           keys: ['h'] },
    { commandName: 'flipViewportVertical',   label: 'Flip V',           keys: ['v'] },
    { commandName: 'rotateViewportCW',       label: 'Rotate CW',        keys: ['r'] },
    { commandName: 'invertViewport',         label: 'Invert',           keys: ['i'] },
    { commandName: 'resetViewport',          label: 'Reset Viewport',   keys: ['space'] },

    // Tools
    { commandName: 'setToolActive', commandOptions: { toolName: 'WindowLevel' }, label: 'Window/Level', keys: ['w'] },
    { commandName: 'setToolActive', commandOptions: { toolName: 'Pan' },         label: 'Pan',          keys: ['p'] },
    { commandName: 'setToolActive', commandOptions: { toolName: 'Zoom' },        label: 'Zoom',         keys: ['z'] },
    { commandName: 'setToolActive', commandOptions: { toolName: 'Length' },      label: 'Length',       keys: ['l'] },
    { commandName: 'setToolActive', commandOptions: { toolName: 'Angle' },       label: 'Angle',        keys: ['a'] },

    // Scroll
    { commandName: 'incrementActiveViewportScroll', label: 'Next Slice',  keys: ['ArrowDown'] },
    { commandName: 'decrementActiveViewportScroll', label: 'Prev Slice',  keys: ['ArrowUp'] },

    // Misc
    { commandName: 'toggleCine',           label: 'Toggle Cine',       keys: ['c'] },
    { commandName: 'toggleOverlayTags',    label: 'Toggle Overlays',   keys: ['o'] },
    { commandName: 'openDICOMTagViewer',   label: 'DICOM Tag Browser', keys: ['t'] },
    { commandName: 'toggleReferenceLines', label: 'Reference Lines',   keys: ['shift+r'] },
  ],

};
