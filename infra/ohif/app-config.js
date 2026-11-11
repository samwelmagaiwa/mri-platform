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

  // Required by OHIF v3: empty arrays = use the extensions/modes baked into the bundle
  extensions: [],
  modes: [],


  // ── GPU / rendering performance ─────────────────────────────────────────────
  useSharedArrayBuffer: 'AUTO',   // progressive volume loading when SAB allowed
  useNorm16Texture: true,         // 16-bit textures → precise window/level in 3D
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

        // Lazy-load study metadata for fast initial open of large MRI series
        enableStudyLazyLoad: true,

        supportsFuzzyMatching: false,
        supportsWildcard:      false,
        supportsReject:        false,

        // Treat single-part responses as valid (Orthanc default behaviour)
        singlepart: 'bulkdata,video,pdf',

        // Progressive streaming (requires useSharedArrayBuffer above)
        retrieveOptions: {
          single: {
            streaming: true,
          },
        },

        requestOptions: {
          auth: function () {
            // Try localStorage first (same-origin: production via Nginx).
            var token = window.localStorage.getItem('mri_viewer_token');
            // Fall back to cookie — set by the Angular app when the OHIF iframe is
            // cross-origin (dev: Angular dev-server:4200 embeds OHIF from Nginx:80).
            if (!token) {
              var m = document.cookie.match(/(?:^|;\s*)mri_viewer_token=([^;]+)/);
              if (m) token = m[1];
            }
            return token ? { Authorization: 'Bearer ' + token } : {};
          },
        },
      },
    },
  ],

  defaultDataSourceName: 'mri',

  // ── Disable OHIF's own OIDC login ───────────────────────────────────────────
  oidc: [],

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

  // ── Longitudinal mode overrides: enable every available tool ───────────────
  modesConfiguration: {
    '@ohif/mode-longitudinal': {
      // Toolbar — explicit list ensures every tool is present even if the
      // mode default omits newer ones from the installed extension version.
      toolbarButtons: [
        // Annotation measurement tools
        { id: 'Length',         type: 'tool', toolName: 'Length' },
        { id: 'Bidirectional',  type: 'tool', toolName: 'Bidirectional' },
        { id: 'ArrowAnnotate', type: 'tool', toolName: 'ArrowAnnotate' },
        { id: 'Angle',          type: 'tool', toolName: 'Angle' },
        { id: 'CobbAngle',      type: 'tool', toolName: 'CobbAngle' },
        { id: 'EllipticalROI',  type: 'tool', toolName: 'EllipticalROI' },
        { id: 'RectangleROI',   type: 'tool', toolName: 'RectangleROI' },
        { id: 'CircleROI',      type: 'tool', toolName: 'CircleROI' },
        { id: 'PlanarFreehandROI', type: 'tool', toolName: 'PlanarFreehandROI' },
        { id: 'SplineROI',      type: 'tool', toolName: 'SplineROI' },
        { id: 'LivewireContour',type: 'tool', toolName: 'LivewireContour' },

        // Window / navigation
        { id: 'WindowLevel', type: 'tool', toolName: 'WindowLevel' },
        { id: 'Pan',         type: 'tool', toolName: 'Pan' },
        { id: 'Zoom',        type: 'tool', toolName: 'Zoom' },
        { id: 'StackScroll', type: 'tool', toolName: 'StackScroll' },
        { id: 'Magnify',     type: 'tool', toolName: 'Magnify' },

        // Advanced overlays / utilities
        { id: 'Probe',                type: 'tool', toolName: 'Probe' },
        { id: 'DICOMTagBrowser',      type: 'tool', toolName: 'DICOMTagBrowser' },
        { id: 'WindowLevelRegion',    type: 'tool', toolName: 'WindowLevelRegion' },
        { id: 'UltrasoundDirectional',type: 'tool', toolName: 'UltrasoundDirectional' },
        { id: 'Calibration',          type: 'tool', toolName: 'Calibration' },
        { id: 'Cine',                 type: 'tool', toolName: 'Cine' },
        { id: 'ReferenceCursors',     type: 'tool', toolName: 'ReferenceCursors' },
        { id: 'CrossHairs',           type: 'tool', toolName: 'CrossHairs' },
      ],
    },
  },
};
