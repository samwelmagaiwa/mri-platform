/**
 * MNH hanging protocols: the layout a study opens in, chosen by modality and body part.
 *
 * The MNH Reading mode activates these plus OHIF's 'default'. OHIF scores every active protocol
 * against the study: protocols whose required rules fail are skipped, the highest score wins,
 * and 'default' (no rules) is the fallback. Within a protocol, the first stage whose viewports
 * can all be filled is shown (e.g. two X-ray views give 1×2, one view gives 1×1).
 *
 * Matching uses ModalitiesInStudy and StudyDescription (study level) and Modality,
 * BodyPartExamined and SeriesDescription (series level), case-insensitively.
 */

const CHEST_TERMS = ['chest', 'thorax', 'thoracic', 'lung', 'pulmo'];
const BRAIN_TERMS = ['brain', 'head', 'cranial', 'cranium', 'skull', 'neuro'];

// Sync groups as in OHIF's own MPR protocols (window/level across planes; segmentations shared).
const VOI_SYNC = { type: 'voi', id: 'mnh-mpr', source: true, target: true, options: { syncColormap: true } };
const SEG_SYNC = {
  type: 'hydrateseg',
  id: 'sameFORId',
  source: true,
  target: true,
  options: { matchingRules: ['sameFOR'] },
};

// Display sets from the current study (the URL may also carry a prior: index 1).
const CURRENT_STUDY = {
  attribute: 'studyInstanceUIDsIndex',
  from: 'options',
  required: true,
  constraint: { equals: { value: 0 } },
};
const PRIOR_STUDY = { ...CURRENT_STUDY, constraint: { equals: { value: 1 } } };
const HAS_IMAGES = { attribute: 'numImageFrames', constraint: { greaterThan: { value: 0 } }, required: true };
const FROM_URL = { attribute: 'isDisplaySetFromUrl', weight: 20, constraint: { equals: true } };

const stackViewport = (displaySetId, extra = {}) => ({
  viewportOptions: {
    viewportType: 'stack',
    toolGroupId: 'default',
    allowUnmatchedView: true,
    initialImageOptions: { preset: 'middle' },
    ...extra,
  },
  displaySets: [{ id: displaySetId }],
});

const grid = (rows, columns) => ({ layoutType: 'grid', properties: { rows, columns } });

// ── Chest CT: axial, sagittal, coronal and 3D, lung window ──────────────────────
const LUNG_VOI = { windowWidth: 1500, windowCenter: -600 };

const chestCtPlane = orientation => ({
  viewportOptions: {
    viewportType: 'volume',
    toolGroupId: 'mpr',
    orientation,
    initialImageOptions: { preset: 'middle' },
    syncGroups: [VOI_SYNC, SEG_SYNC],
  },
  displaySets: [{ id: 'chestCtVolume', options: { voi: LUNG_VOI } }],
});

export const chestCt = {
  id: '@mnh/hp-chest-ct',
  name: 'MNH Chest CT',
  description: 'Chest CT: axial, sagittal, coronal and 3D, lung window',
  numberOfPriorsReferenced: 0,
  protocolMatchingRules: [
    { id: 'ct', attribute: 'ModalitiesInStudy', constraint: { contains: 'CT' }, required: true, weight: 10 },
    { id: 'chest', attribute: 'StudyDescription', constraint: { containsI: CHEST_TERMS }, required: true, weight: 50 },
  ],
  toolGroupIds: ['default', 'mpr', 'volume3d'],
  displaySetSelectors: {
    chestCt: {
      studyMatchingRules: [CURRENT_STUDY],
      seriesMatchingRules: [
        { attribute: 'Modality', constraint: { equals: 'CT' }, required: true },
        HAS_IMAGES,
        // Prefer a lung-kernel / lung-window series, then any volume of the chest.
        { attribute: 'SeriesDescription', constraint: { containsI: ['lung', 'pulmo'] }, weight: 30 },
        { attribute: 'BodyPartExamined', constraint: { containsI: CHEST_TERMS }, weight: 10 },
        { attribute: 'isReconstructable', constraint: { equals: { value: true } }, weight: 5 },
        FROM_URL,
      ],
    },
    chestCtVolume: {
      studyMatchingRules: [CURRENT_STUDY],
      seriesMatchingRules: [
        { attribute: 'Modality', constraint: { equals: 'CT' }, required: true },
        { attribute: 'isReconstructable', constraint: { equals: { value: true } }, required: true },
        { attribute: 'SeriesDescription', constraint: { containsI: ['lung', 'pulmo'] }, weight: 30 },
        FROM_URL,
      ],
    },
  },
  stages: [
    {
      id: 'chest-2x2',
      name: 'Axial · Sagittal · Coronal · 3D',
      viewportStructure: grid(2, 2),
      stageActivation: { enabled: { minViewportsMatched: 4 } },
      viewports: [
        chestCtPlane('axial'),
        chestCtPlane('sagittal'),
        chestCtPlane('coronal'),
        {
          viewportOptions: {
            viewportType: 'volume3d',
            toolGroupId: 'volume3d',
            orientation: 'coronal',
            customViewportProps: { hideOverlays: true },
            syncGroups: [SEG_SYNC],
          },
          displaySets: [{ id: 'chestCtVolume', options: { displayPreset: { CT: 'CT-Bone', MR: 'MR-Default', default: 'CT-Bone' } } }],
        },
      ],
    },
    {
      // No reconstructable series (e.g. only a scout): a single axial stack.
      id: 'chest-1x1',
      name: 'Axial',
      viewportStructure: grid(1, 1),
      viewports: [
        { ...stackViewport('chestCt'), displaySets: [{ id: 'chestCt', options: { voi: LUNG_VOI } }] },
      ],
    },
  ],
};

// ── CT / MR brain: axial, beside the matching prior when there is one ───────────
const brainSeries = studyRule => ({
  studyMatchingRules: [studyRule],
  seriesMatchingRules: [
    HAS_IMAGES,
    { attribute: 'Modality', constraint: { containsI: ['CT', 'MR'] }, required: true },
    { attribute: 'SeriesDescription', constraint: { containsI: ['ax', 'axial', 'tra'] }, weight: 20 },
    { attribute: 'BodyPartExamined', constraint: { containsI: BRAIN_TERMS }, weight: 10 },
    FROM_URL,
  ],
});

export const brain = {
  id: '@mnh/hp-brain',
  name: 'MNH Brain',
  description: 'CT or MR brain: axial, with the matching prior beside it when there is one',
  numberOfPriorsReferenced: 1,
  protocolMatchingRules: [
    { id: 'ct-or-mr', attribute: 'ModalitiesInStudy', constraint: { containsI: ['CT', 'MR'] }, required: true, weight: 10 },
    { id: 'brain', attribute: 'StudyDescription', constraint: { containsI: BRAIN_TERMS }, required: true, weight: 50 },
  ],
  toolGroupIds: ['default'],
  displaySetSelectors: {
    brainCurrent: brainSeries(CURRENT_STUDY),
    brainPrior: brainSeries(PRIOR_STUDY),
  },
  stages: [
    {
      id: 'brain-with-prior',
      name: 'Current · Prior',
      viewportStructure: grid(1, 2),
      stageActivation: { enabled: { minViewportsMatched: 2 } },
      viewports: [
        stackViewport('brainCurrent', {
          syncGroups: [{ type: 'stackimage', id: 'mnh-brain-compare', source: true, target: true }],
        }),
        stackViewport('brainPrior', {
          syncGroups: [{ type: 'stackimage', id: 'mnh-brain-compare', source: true, target: true }],
        }),
      ],
    },
    {
      id: 'brain-1x1',
      name: 'Axial',
      viewportStructure: grid(1, 1),
      viewports: [stackViewport('brainCurrent')],
    },
  ],
};

// ── Plain X-ray (CR/DX): 1×2 for two views, otherwise 1×1 ──────────────────────
const xrayView = {
  studyMatchingRules: [CURRENT_STUDY],
  seriesMatchingRules: [
    HAS_IMAGES,
    { attribute: 'Modality', constraint: { containsI: ['CR', 'DX'] }, required: true },
    FROM_URL,
  ],
};

export const xray = {
  id: '@mnh/hp-xray',
  name: 'MNH X-ray',
  description: 'Plain X-ray: two views side by side, or one view',
  numberOfPriorsReferenced: 0,
  protocolMatchingRules: [
    { id: 'cr-or-dx', attribute: 'ModalitiesInStudy', constraint: { containsI: ['CR', 'DX'] }, required: true, weight: 40 },
  ],
  toolGroupIds: ['default'],
  displaySetSelectors: { xrayView },
  stages: [
    {
      id: 'xray-1x2',
      name: 'Two views',
      viewportStructure: grid(1, 2),
      stageActivation: { enabled: { minViewportsMatched: 2 } },
      viewports: [
        { ...stackViewport('xrayView'), displaySets: [{ id: 'xrayView', matchedDisplaySetsIndex: 0 }] },
        { ...stackViewport('xrayView'), displaySets: [{ id: 'xrayView', matchedDisplaySetsIndex: 1 }] },
      ],
    },
    {
      id: 'xray-1x1',
      name: 'One view',
      viewportStructure: grid(1, 1),
      viewports: [stackViewport('xrayView')],
    },
  ],
};

// ── Ultrasound / angiography / cine: one viewport (cine controls: Phase C) ─────
export const cine = {
  id: '@mnh/hp-cine',
  name: 'MNH Cine',
  description: 'Ultrasound, angiography and other cine series: one viewport',
  numberOfPriorsReferenced: 0,
  protocolMatchingRules: [
    { id: 'us-or-xa', attribute: 'ModalitiesInStudy', constraint: { containsI: ['US', 'XA', 'IVUS'] }, required: true, weight: 40 },
  ],
  toolGroupIds: ['default'],
  displaySetSelectors: {
    cineSeries: {
      studyMatchingRules: [CURRENT_STUDY],
      seriesMatchingRules: [
        HAS_IMAGES,
        // Prefer multi-frame (cine) series.
        { attribute: 'numImageFrames', constraint: { greaterThan: { value: 1 } }, weight: 20 },
        FROM_URL,
      ],
    },
  },
  stages: [
    {
      id: 'cine-1x1',
      name: 'Cine',
      viewportStructure: grid(1, 1),
      viewports: [stackViewport('cineSeries', { initialImageOptions: { preset: 'first' } })],
    },
  ],
};

// ── PET/CT: CT, fusion and PET side by side ────────────────────────────────────
const volumeSeries = modality => ({
  studyMatchingRules: [CURRENT_STUDY],
  seriesMatchingRules: [
    { attribute: 'Modality', constraint: { equals: modality }, required: true },
    { attribute: 'isReconstructable', constraint: { equals: { value: true } }, required: true },
    // Attenuation-corrected PET, as in OHIF's own PET/CT protocol.
    ...(modality === 'PT'
      ? [{ attribute: 'SeriesDescription', constraint: { doesNotContain: { value: 'Uncorrected' } }, weight: 2 }]
      : []),
  ],
});

const PET_COLORMAP = {
  name: 'hsv',
  // Low PET values stay transparent so the CT shows through (OHIF's fusion ramp).
  opacity: [
    { value: 0, opacity: 0 },
    { value: 0.1, opacity: 0.8 },
    { value: 1, opacity: 0.9 },
  ],
};

const petCtViewport = displaySets => ({
  viewportOptions: {
    viewportType: 'volume',
    toolGroupId: 'mpr',
    orientation: 'axial',
    initialImageOptions: { preset: 'middle' },
    syncGroups: [{ type: 'cameraPosition', id: 'mnh-petct-axial', source: true, target: true }, SEG_SYNC],
  },
  displaySets,
});

export const petCt = {
  id: '@mnh/hp-petct',
  name: 'MNH PET/CT',
  description: 'PET/CT: CT, fused PET on CT, and PET',
  numberOfPriorsReferenced: 0,
  protocolMatchingRules: [
    { id: 'pt', attribute: 'ModalitiesInStudy', constraint: { contains: 'PT' }, required: true, weight: 30 },
    { id: 'ct', attribute: 'ModalitiesInStudy', constraint: { contains: 'CT' }, required: true, weight: 30 },
  ],
  toolGroupIds: ['mpr'],
  displaySetSelectors: {
    ctVolume: volumeSeries('CT'),
    ptVolume: volumeSeries('PT'),
  },
  stages: [
    {
      id: 'petct-fusion',
      name: 'CT · Fusion · PET',
      viewportStructure: grid(1, 3),
      viewports: [
        petCtViewport([{ id: 'ctVolume' }]),
        petCtViewport([{ id: 'ctVolume' }, { id: 'ptVolume', options: { colormap: PET_COLORMAP } }]),
        petCtViewport([{ id: 'ptVolume', options: { invert: true } }]),
      ],
    },
  ],
};

export const MNH_HANGING_PROTOCOLS = [chestCt, brain, xray, cine, petCt];
