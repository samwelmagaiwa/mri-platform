import longitudinalMode, {
  modeInstance as viewerInstance,
  extensionDependencies as viewerDependencies,
  longitudinalRoute,
} from '@ohif/mode-longitudinal';
import { startMnhCine } from '@mnh/extension-mnh';
import { id } from './id';

/**
 * MNH Reading — the viewer mode for MNH radiologists, at /ohif/viewer (the app's viewer page).
 *
 * OHIF's default viewer mode exactly as before (same panels, toolbar and tool groups, so the MNH
 * page customisations — toolbar groups, Blend, Export, Help, W/L menu, About card — still apply),
 * plus the MNH hanging protocols: chest CT 2×2 with 3D, brain with prior, X-ray, cine and PET/CT
 * fusion, falling back to OHIF's default layout when none matches; and a DICOM Tags panel at the
 * right, after OHIF's segmentation and measurement panels; and the MNH cine player (frame stepping,
 * 1–60 FPS, loop), opening by itself for ultrasound, angiography and multi-frame clips; and fusion
 * controls (colormap, opacity) at the top of any viewport showing PET on CT.
 * OHIF's plain viewer stays available as the fallback at /ohif/basic.
 */

const MNH_EXTENSION = '@mnh/extension-mnh';

export const extensionDependencies = {
  ...viewerDependencies,
  [MNH_EXTENSION]: '^3.13.0',
};

const DICOM_TAGS_PANEL = `${MNH_EXTENSION}.panelModule.dicomTags`;

// OHIF's viewer route with the DICOM Tags panel added last on the right. layoutTemplate clones
// `this.layoutInstance`, so the route keeps OHIF's template and only the layout is replaced.
const readingRoute = {
  ...longitudinalRoute,
  layoutInstance: {
    ...longitudinalRoute.layoutInstance,
    props: {
      ...longitudinalRoute.layoutInstance.props,
      rightPanels: [...longitudinalRoute.layoutInstance.props.rightPanels, DICOM_TAGS_PANEL],
    },
  },
};

// Undoes the cine set-up of the current visit to the mode (see onModeEnter).
let stopMnhCine = null;

// Fusion controls in the viewport corner toolbar (top middle, empty in OHIF), next to OHIF's own
// corner buttons; the evaluator hides them except on fused viewports.
const FUSION_BUTTON = {
  id: 'mnhFusionControls',
  uiType: 'mnh.fusionControls',
  props: { evaluate: { name: 'evaluate.mnh.fusionControls', hideWhenDisabled: true } },
};

const MNH_PROTOCOLS = [
  '@mnh/hp-chest-ct',
  '@mnh/hp-brain',
  '@mnh/hp-xray',
  '@mnh/hp-cine',
  '@mnh/hp-petct',
  'default',
];

export const modeInstance = {
  ...viewerInstance,
  id,
  // The address the app's viewer page opens; OHIF's default mode is unregistered in the build
  // (build/register-plugins.mjs), its plain fallback stays at /ohif/basic.
  routeName: 'viewer',
  displayName: 'MNH Reading',
  extensions: extensionDependencies,
  hangingProtocol: MNH_PROTOCOLS,
  routes: [readingRoute],
  toolbarButtons: [...viewerInstance.toolbarButtons, FUSION_BUTTON],
  toolbarSections: [...viewerInstance.toolbarSections, { 'viewportActionMenu.topMiddle': [FUSION_BUTTON.id] }],
  onModeEnter(args) {
    viewerInstance.onModeEnter.call(this, args);
    stopMnhCine = startMnhCine(args.servicesManager);
  },
  onModeExit(args) {
    stopMnhCine?.();
    stopMnhCine = null;
    viewerInstance.onModeExit.call(this, args);
  },
};

const mode = {
  ...longitudinalMode,
  id,
  modeInstance,
  extensionDependencies,
};

export default mode;
