import longitudinalMode, {
  modeInstance as viewerInstance,
  extensionDependencies as viewerDependencies,
} from '@ohif/mode-longitudinal';
import { id } from './id';

/**
 * MNH Reading — the viewer mode for MNH radiologists, at /ohif/viewer (the app's viewer page).
 *
 * OHIF's default viewer mode exactly as before (same panels, toolbar and tool groups, so the MNH
 * page customisations — toolbar groups, Blend, Export, Help, W/L menu, About card — still apply),
 * plus the MNH hanging protocols: chest CT 2×2 with 3D, brain with prior, X-ray, cine and PET/CT
 * fusion, falling back to OHIF's default layout when none matches.
 * OHIF's plain viewer stays available as the fallback at /ohif/basic.
 */

const MNH_EXTENSION = '@mnh/extension-mnh';

export const extensionDependencies = {
  ...viewerDependencies,
  [MNH_EXTENSION]: '^3.13.0',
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
};

const mode = {
  ...longitudinalMode,
  id,
  modeInstance,
  extensionDependencies,
};

export default mode;
