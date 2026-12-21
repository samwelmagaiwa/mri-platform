/**
 * Builds a structured report DRAFT from AI findings.
 *
 * Deterministic and template-based: every sentence comes from a measured AI
 * finding (size, volume, side, model) — nothing is invented.  The draft is
 * advisory; the radiologist edits it and remains responsible for the signed
 * report (FR-034).  Rejected findings are left out; findings not yet reviewed
 * are marked "(not yet reviewed)".
 */

import { AnalysisJob, SuggestedRegion } from '../../core/models/analysis.model';
import { StudyDetail } from '../../core/models/study.model';

/** Geometry payload written by services/inference (measure.py). */
export interface AiGeometry {
  finding?: 'brain_tumour' | 'lung_nodule' | 'pancreatic_lesion' | 'organ_volumetry' | string;
  model?: string;
  model_version?: string;
  modality?: string;
  body_region?: string;
  series?: string[];
  channels_substituted?: Record<string, string>;
  lesion_index?: number;
  volume_ml?: number;
  volume_is_estimate?: boolean;
  size_mm?: { rl: number; ap: number; si: number };
  max_diameter_mm?: number;
  mean_axial_diameter_mm?: number;
  side?: 'right' | 'left' | 'midline';
  crosses_midline?: boolean;
  vertical_zone?: 'upper' | 'middle' | 'lower';
  tumour_core_ml?: number;
  enhancing_ml?: number;
  oedema_ml?: number;
  pancreas_volume_ml?: number;
  organs?: { name: string; volume_ml: number; confidence: number; partially_in_scan: boolean }[];
}

export interface AiFinding {
  region: SuggestedRegion;
  geo: AiGeometry;
  reviewed: boolean;
}

export interface AiDraft {
  content: string;
  impression: string;
  findingCount: number;
}

const MODEL_LABEL: Record<string, string> = {
  brats_mri_segmentation: 'brain tumour segmentation (MONAI BraTS SegResNet)',
  lung_nodule_ct_detection: 'pulmonary nodule detection (MONAI RetinaNet, LUNA16)',
  pancreas_ct_dints_segmentation: 'pancreas and pancreatic tumour segmentation (MONAI DiNTS)',
  wholeBody_ct_segmentation: 'whole-body organ segmentation (MONAI SegResNet, 104 structures)',
};

export function parseGeometry(region: SuggestedRegion): AiGeometry {
  const raw = region.reviewStatus === 'EDITED' && region.editedGeometry ? region.editedGeometry : region.geometry;
  try {
    const g = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return (g && typeof g === 'object') ? (g as AiGeometry) : {};
  } catch {
    return {};
  }
}

/** Usable findings: everything except REJECTED, in a stable clinical order. */
export function collectFindings(regions: SuggestedRegion[]): AiFinding[] {
  const order = ['brain_tumour', 'lung_nodule', 'pancreatic_lesion', 'organ_volumetry'];
  return regions
    .filter(r => r.reviewStatus !== 'REJECTED')
    .map(r => ({ region: r, geo: parseGeometry(r), reviewed: r.reviewStatus !== 'PENDING' }))
    .sort((a, b) => {
      const oa = order.indexOf(a.geo.finding ?? ''), ob = order.indexOf(b.geo.finding ?? '');
      return (oa < 0 ? 99 : oa) - (ob < 0 ? 99 : ob) || (a.geo.lesion_index ?? 0) - (b.geo.lesion_index ?? 0);
    });
}

// ── formatting helpers ──────────────────────────────────────────────────────

const mm = (v?: number) => (v == null ? '?' : (Math.round(v * 10) / 10).toString());
const ml = (v?: number) => {
  if (v == null) return '?';
  if (v >= 100) return Math.round(v).toLocaleString('en-GB');
  return (Math.round(v * 10) / 10).toString();
};
const pct = (v: number) => `${Math.round(v * 100)}%`;
const dims = (s?: { rl: number; ap: number; si: number }) =>
  s ? `${mm(s.rl)} × ${mm(s.ap)} × ${mm(s.si)} mm (RL × AP × CC)` : 'size not available';
const sideWord = (side?: string, crosses?: boolean) => {
  if (side === 'midline') return 'midline';
  const base = side === 'right' ? 'right-sided' : side === 'left' ? 'left-sided' : '';
  return crosses ? `${base} (crossing the midline)`.trim() : base;
};
const reviewTag = (f: AiFinding) => (f.reviewed ? '' : ' (not yet reviewed)');
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// ── section builders ────────────────────────────────────────────────────────

function brainFinding(f: AiFinding): string {
  const g = f.geo;
  const parts = [
    `${cap(sideWord(g.side, g.crosses_midline) || 'Intracranial')} intracranial lesion ${g.lesion_index ?? ''}`.replace(/\s+/g, ' ').trim()
      + ` measuring ${dims(g.size_mm)}, total abnormal volume ${ml(g.volume_ml)} mL.`,
  ];
  if (g.tumour_core_ml != null) {
    const nonEnh = Math.max((g.tumour_core_ml ?? 0) - (g.enhancing_ml ?? 0), 0);
    parts.push(
      `Components: enhancing ${ml(g.enhancing_ml)} mL, non-enhancing/necrotic core ${ml(nonEnh)} mL, ` +
      `surrounding signal abnormality (oedema) ${ml(g.oedema_ml)} mL.`,
    );
  }
  parts.push(`AI confidence ${pct(f.region.confidence)}${reviewTag(f)}.`);
  return parts.join(' ');
}

function noduleFinding(f: AiFinding): string {
  const g = f.geo;
  const where = [sideWord(g.side) === 'midline' ? 'central' : g.side, g.vertical_zone ? `${g.vertical_zone} zone` : '']
    .filter(Boolean).join(' ');
  // Nodule volumes are conventionally given in mm³ (1 mL = 1000 mm³)
  const vol = g.volume_ml == null ? '?' : `${Math.round(g.volume_ml * 1000).toLocaleString('en-GB')} mm³`;
  return `Nodule ${g.lesion_index ?? ''}: ${where || 'location not available'}, ${dims(g.size_mm)}, ` +
    `mean axial diameter ${mm(g.mean_axial_diameter_mm)} mm, estimated volume ${vol}. ` +
    `AI probability ${pct(f.region.confidence)}${reviewTag(f)}.`;
}

function pancreasFinding(f: AiFinding): string {
  const g = f.geo;
  return `Suspected pancreatic lesion ${g.lesion_index ?? ''}`.trim() +
    ` measuring ${dims(g.size_mm)}, volume ${ml(g.volume_ml)} mL` +
    (g.pancreas_volume_ml != null ? ` (segmented pancreas volume ${ml(g.pancreas_volume_ml)} mL)` : '') +
    `. AI confidence ${pct(f.region.confidence)}${reviewTag(f)}.`;
}

function organLines(f: AiFinding): string[] {
  const organs = f.geo.organs ?? [];
  const lines = organs.map(o =>
    `  - ${cap(o.name)}: ${ml(o.volume_ml)} mL` + (o.partially_in_scan ? ' (partly outside the scan range — under-measured)' : ''),
  );
  return lines.length ? lines : ['  - No organ could be measured.'];
}

// ── public API ──────────────────────────────────────────────────────────────

/** The per-region finding lines shared by the full AI draft and the "insert AI findings" action. */
function findingLines(findings: AiFinding[]): string[] {
  const by = (t: string) => findings.filter(f => f.geo.finding === t);
  const brain = by('brain_tumour');
  const nodules = by('lung_nodule');
  const pancreas = by('pancreatic_lesion');
  const organs = by('organ_volumetry');
  const c: string[] = [];
  if (!findings.length) {
    c.push('The AI did not detect a suspicious finding in the analysed series.');
  }
  if (brain.length) {
    c.push('Brain:');
    brain.forEach(f => c.push(`  - ${brainFinding(f)}`));
  }
  if (nodules.length) {
    c.push('Lungs:');
    nodules.forEach(f => c.push(`  - ${noduleFinding(f)}`));
  }
  if (pancreas.length) {
    c.push('Pancreas:');
    pancreas.forEach(f => c.push(`  - ${pancreasFinding(f)}`));
  }
  if (organs.length) {
    c.push('Organ volumes (AI segmentation; measurements only, not a diagnosis):');
    organs.forEach(f => c.push(...organLines(f)));
  }
  return c;
}

/**
 * Only the AI findings of a study as report text (no technique / impression scaffold): what the
 * radiologist inserts at the caret. Rejected findings are left out; unreviewed ones are marked.
 */
export function buildAiFindingsText(regions: SuggestedRegion[]): string {
  const findings = collectFindings(regions);
  return ['AI FINDINGS (advisory - verify against the images):', ...findingLines(findings)].join('\n');
}

export function buildAiDraft(study: StudyDetail | null, job: AnalysisJob, regions: SuggestedRegion[]): AiDraft {
  const findings = collectFindings(regions);
  const by = (t: string) => findings.filter(f => f.geo.finding === t);
  const brain = by('brain_tumour');
  const nodules = by('lung_nodule');
  const pancreas = by('pancreatic_lesion');
  const organs = by('organ_volumetry');

  const models = Array.from(new Set(findings.map(f => f.geo.model).filter((m): m is string => !!m)));
  const modelText = models.length
    ? models.map(m => {
        const v = findings.find(f => f.geo.model === m)?.geo.model_version;
        return `${MODEL_LABEL[m] ?? m}${v ? ` v${v}` : ''}`;
      }).join('; ')
    : `${job.modelName} v${job.modelVersion}`;
  const series = Array.from(new Set(findings.flatMap(f => f.geo.series ?? [])));
  const substituted = brain.find(f => f.geo.channels_substituted && Object.keys(f.geo.channels_substituted).length)
    ?.geo.channels_substituted;
  const generated = new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  const c: string[] = [];
  c.push(`AI-ASSISTED DRAFT — generated ${generated}. Advisory only: verify every statement against the images before signing.`);
  c.push('');
  c.push('CLINICAL INFORMATION:');
  c.push('[To be completed by the radiologist]');
  c.push('');
  c.push('TECHNIQUE:');
  const desc = study?.description ?? '';
  const exam = study?.modality && !desc.toUpperCase().startsWith(study.modality.toUpperCase())
    ? `${study.modality} ${desc}`.trim()
    : desc || study?.modality || '';
  c.push(`${exam || 'Imaging study'}${study?.studyDate ? ` dated ${study.studyDate}` : ''}.`);
  c.push(`AI analysis: ${modelText}.`);
  if (series.length) c.push(`Series analysed by the AI: ${series.join(', ')}.`);
  if (substituted) {
    c.push(
      'Note: missing MRI sequence(s) were substituted for the AI — ' +
      Object.entries(substituted).map(([miss, used]) => `${miss} ← ${used}`).join(', ') +
      '; brain-tumour measurements are less reliable as a result.',
    );
  }
  c.push('');
  c.push('FINDINGS:');
  c.push(...findingLines(findings));
  c.push('');
  c.push('[Radiologist: describe any further findings not covered by the AI]');

  // ── Impression ────────────────────────────────────────────────────────────
  const imp: string[] = [];
  let n = 1;
  if (brain.length) {
    const largest = [...brain].sort((a, b) => (b.geo.volume_ml ?? 0) - (a.geo.volume_ml ?? 0))[0].geo;
    const where = sideWord(largest.side, largest.crosses_midline);
    const size = `${mm(largest.max_diameter_mm)} mm, ${ml(largest.volume_ml)} mL`;
    const enh = (largest.enhancing_ml ?? 0) > 0 ? ', with an enhancing component' : '';
    imp.push(
      (brain.length === 1
        ? `${n++}. ${cap(`${where} intracranial lesion`.trim())} detected by the AI (${size})${enh}.`
        : `${n++}. ${brain.length} intracranial lesions detected by the AI; largest ${where} (${size})${enh}.`.replace(/\s+/g, ' ')) +
      ' Requires radiologist confirmation and characterisation.',
    );
  }
  if (nodules.length) {
    const largest = [...nodules].sort((a, b) => (b.geo.mean_axial_diameter_mm ?? 0) - (a.geo.mean_axial_diameter_mm ?? 0))[0].geo;
    const where = [largest.side, largest.vertical_zone ? `${largest.vertical_zone} zone` : ''].filter(Boolean).join(' ');
    imp.push(
      (nodules.length === 1
        ? `${n++}. One pulmonary nodule detected by the AI: ${mm(largest.mean_axial_diameter_mm)} mm (${where}).`
        : `${n++}. ${nodules.length} pulmonary nodules detected by the AI; largest ${mm(largest.mean_axial_diameter_mm)} mm (${where}).`) +
      ' Confirm, then apply the appropriate follow-up guideline.',
    );
  }
  if (pancreas.length) {
    imp.push(
      `${n++}. Possible pancreatic lesion${pancreas.length > 1 ? 's' : ''} flagged by the AI ` +
      `(largest ${mm(Math.max(...pancreas.map(p => p.geo.max_diameter_mm ?? 0)))} mm). Requires confirmation; the pancreas model has modest accuracy.`,
    );
  }
  if (organs.length && !brain.length && !nodules.length && !pancreas.length) {
    imp.push(`${n++}. Organ volumes measured by the AI — see findings; no focal lesion flagged.`);
  }
  if (!findings.length) {
    imp.push('1. No suspicious finding detected by the AI. Full radiologist review of all images is still required.');
  }
  imp.push('');
  imp.push('[Radiologist: final impression and recommendations]');

  return { content: c.join('\n'), impression: imp.join('\n'), findingCount: findings.length };
}
