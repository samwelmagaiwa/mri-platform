/**
 * AI models named by the clinical job they do.
 *
 * Mirrors services/inference/app/pipelines/routing.py (FUNCTIONS).  The API's
 * GET /studies/{id}/analysis/models returns the authoritative list for a study;
 * `fallbackPlan` is only used when that endpoint is unavailable.
 */

import { StudyDetail } from '../models/study.model';

export interface AiFunction {
  id: string;
  name: string;
  description: string;
  modality: 'MR' | 'CT';
  region: 'brain' | 'chest' | 'abdomen';
  typicalMinutes: string;
  installed: boolean;
  applicable: boolean | null;
  /** Switched on by an administrator. Switched-off models are never offered or run. */
  enabled?: boolean;
  /** Not clinically validated — always shown with its caution label. */
  experimental?: boolean;
  caution?: string | null;
}

/** An AI model with its administrator switch (GET /api/v1/ai-models). */
export interface AiModelSwitch {
  id: string;
  name: string;
  description: string | null;
  modality: string | null;
  region: string | null;
  typicalMinutes: string | null;
  installed: boolean;
  enabled: boolean;
  experimental: boolean;
  caution: string | null;
  updatedAt: string;
}

export interface AiPlan {
  modality: string | null;
  regions: string[];
  functions: AiFunction[];
  reason: string | null;      // why no model fits (e.g. CT head)
  fromServer: boolean;
}

export const AI_FUNCTIONS: Omit<AiFunction, 'installed' | 'applicable'>[] = [
  { id: 'brain-tumour-segmentation', name: 'Brain Tumour Segmentation', modality: 'MR', region: 'brain',
    typicalMinutes: '2–5',
    description: 'Outlines brain tumours on MRI: enhancing tumour, necrotic core and oedema, with volumes.' },
  { id: 'lung-nodule-detection', name: 'Lung Nodule Detection', modality: 'CT', region: 'chest',
    typicalMinutes: '2–5',
    description: 'Finds pulmonary nodules on chest CT with size, location and probability.' },
  { id: 'pancreatic-lesion-detection', name: 'Pancreatic Lesion Detection', modality: 'CT', region: 'abdomen',
    typicalMinutes: '5–10',
    description: 'Outlines the pancreas and suspected pancreatic tumours on abdominal CT.' },
  { id: 'abdominal-organ-volumetry', name: 'Abdominal Organ Volumetry', modality: 'CT', region: 'abdomen',
    typicalMinutes: '3–8',
    description: 'Measures liver, spleen, kidney and other organ volumes on abdominal CT.' },
];

const has = (text: string, words: string[]) =>
  words.some(w => new RegExp(`(^|[^A-Z])${w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`).test(text));

/**
 * Best-effort applicability from modality + study description (server plan preferred).
 * `switches`: the administrator switches — only switched-on models are offered.
 */
export function fallbackPlan(study: StudyDetail | null, switches: AiModelSwitch[] = []): AiPlan {
  const modality = (study?.modality ?? '').toUpperCase();
  const text = `${study?.description ?? ''}`.toUpperCase();
  const regions = new Set<string>();
  if (has(text, ['BRAIN', 'HEAD', 'CEREBR', 'CRANI', 'NEURO'])) regions.add('brain');
  if (has(text, ['CHEST', 'THORAX', 'THORAC', 'LUNG', 'PULMON', 'CTPA', 'HRCT', 'TORSO', 'WHOLE BODY'])) regions.add('chest');
  if (has(text, ['ABD', 'PELVI', 'PANCREA', 'LIVER', 'HEPAT', 'KUB', 'RENAL', 'KIDNEY', 'TORSO', 'WHOLE BODY'])) regions.add('abdomen');

  const byId = new Map(switches.map(s => [s.id, s]));
  const fitting = AI_FUNCTIONS
    .filter(f => f.modality === modality && regions.has(f.region));
  const functions: AiFunction[] = fitting
    .filter(f => byId.get(f.id)?.enabled === true)          // unknown switch state ⇒ not offered
    .map(f => {
      const s = byId.get(f.id)!;
      return { ...f, installed: s.installed, applicable: true, enabled: true,
               experimental: s.experimental, caution: s.caution };
    });
  let reason: string | null = null;
  if (!functions.length && fitting.length) {
    reason = `The AI models for this study are switched off by an administrator: ${
      fitting.map(f => f.name).join(', ')}.`;
  } else if (!fitting.length) {
    reason = modality === 'CT' && regions.has('brain')
      ? 'CT of the head — no head-CT model is installed.'
      : modality === 'MR' && !regions.has('brain')
        ? 'MRI of a region other than the brain — no model for it.'
        : 'Could not tell which body region this study covers from its description.';
  }
  return { modality: modality || null, regions: [...regions], functions, reason, fromServer: false };
}
