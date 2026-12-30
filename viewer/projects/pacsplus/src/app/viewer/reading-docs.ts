/**
 * DICOM documents the viewer stores on the server so measurements and key images survive the
 * window and follow the exam to every workstation:
 *
 *  - annotations → a Structured Report (SR, TID 1500 "Measurement Report", written by the
 *    Cornerstone3D adapters), one document per save, in the author's own series;
 *  - key images  → a Key Object Selection document (KO, TID 2010), likewise.
 *
 * This module only converts between viewer state and bytes. Everything read back from the server
 * is untrusted: size, class, study, referenced images, tool names, counts, coordinates and text are
 * all checked before anything reaches Cornerstone.
 */
import { adaptersSR } from '@cornerstonejs/adapters';
import { metaData } from '@cornerstonejs/core';
import type { Types as ToolTypes } from '@cornerstonejs/tools';
import { data as dcm, type Dataset } from '@dcmjs-org/dcmjs';
import { isValidUid } from '../core/dicom-json';
import { ViewExam, ViewImage } from './exam.model';
import { ANNOTATION_TOOLS } from './tools';

export const SR_SOP_CLASSES = ['1.2.840.10008.5.1.4.1.1.88.22', '1.2.840.10008.5.1.4.1.1.88.34'];
export const KO_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.88.59';
export const ANNOTATION_SERIES_NUMBER = 9001;
export const KEY_IMAGE_SERIES_NUMBER = 9002;
// Written into saved DICOM objects and matched when they are read back: not the product's display name, so never rename it.
const MANUFACTURER = 'MNH PACS';
const SERIES_PREFIX = { sr: 'MNH PACS annotations', ko: 'MNH PACS key images' } as const;

/** Largest document accepted from the server, and largest set the viewer will write or restore. */
export const MAX_DOC_BYTES = 4 * 1024 * 1024;
export const MAX_ANNOTATIONS = 2000;
export const MAX_KEY_IMAGES = 2000;
const MAX_TEXT = 256;

export type DocKind = 'sr' | 'ko';

/** The series description a user's documents carry (LO is limited to 64 characters). */
export function seriesDescription(kind: DocKind, username: string): string {
  return `${SERIES_PREFIX[kind]} - ${safeUser(username)}`.slice(0, 64);
}

/** True for a series the viewer itself wrote (any user's): it is not an image series. */
export function isReadingSeries(modality: string, description: string): boolean {
  return (modality === 'SR' && description.startsWith(SERIES_PREFIX.sr)) || (modality === 'KO' && description.startsWith(SERIES_PREFIX.ko));
}

/**
 * Objects that are not plain images: documents and plans without pixels, and segmentations and registrations,
 * which need an overlay renderer (a segmentation's frames are label masks, meaningless as an image stack).
 */
export const NON_IMAGE_MODALITIES = new Set(['SR', 'KO', 'PR', 'DOC', 'SEG', 'RTSTRUCT', 'RTPLAN', 'REG']);

/** User name reduced to a conservative charset: it ends up in DICOM LO / PN values. */
export function safeUser(username: string): string {
  return (username ?? '').replace(/[^A-Za-z0-9._@-]/g, '').slice(0, 40) || 'user';
}

const frameOf = (imageId: string): number => Number(/\/frames\/(\d+)$/.exec(imageId)?.[1] ?? 1) || 1;

function nowParts(d: Date): { date: string; time: string; epoch: number } {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return {
    date: `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`,
    time: `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`,
    epoch: Math.floor(d.getTime() / 1000),
  };
}

const PATIENT_STUDY_KEYS = [
  'PatientName', 'PatientID', 'PatientBirthDate', 'PatientSex', 'StudyInstanceUID', 'StudyDate', 'StudyTime',
  'ReferringPhysicianName', 'StudyID', 'AccessionNumber',
] as const;

/** Patient and study attributes of the exam, copied from its first instance so the documents file under the same patient. */
function patientStudyTags(exam: ViewExam): Record<string, unknown> {
  const meta = exam.series[0]?.images[0]?.meta;
  if (!meta) throw new Error('This exam has no instance metadata to attach a document to.');
  const n = dcm.DicomMetaDictionary.naturalizeDataset(meta) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of PATIENT_STUDY_KEYS) if (n[k] !== undefined) out[k] = n[k];
  out['StudyInstanceUID'] = exam.studyUid;
  return out;
}

function toBytes(dataset: Dataset): Uint8Array {
  const out = new Uint8Array(dcm.datasetToDict(dataset).write());
  if (out.byteLength > MAX_DOC_BYTES) throw new Error('The document is too large to store.');
  return out;
}

/** Common series/instance header of both document kinds. */
function documentHeader(kind: DocKind, exam: ViewExam, user: string, seriesUid: string, now: Date): Record<string, unknown> {
  const t = nowParts(now);
  return {
    ...patientStudyTags(exam),
    SpecificCharacterSet: 'ISO_IR 192',
    Modality: kind === 'sr' ? 'SR' : 'KO',
    SeriesInstanceUID: seriesUid,
    SOPInstanceUID: dcm.DicomMetaDictionary.uid(),
    SeriesNumber: kind === 'sr' ? ANNOTATION_SERIES_NUMBER : KEY_IMAGE_SERIES_NUMBER,
    SeriesDescription: seriesDescription(kind, user),
    // Instances in a series are ordered by this number; seconds since 1970 fits IS (≤ 12 characters).
    InstanceNumber: t.epoch,
    ContentDate: t.date,
    ContentTime: t.time,
    SeriesDate: t.date,
    SeriesTime: t.time,
    Manufacturer: MANUFACTURER,
    ManufacturerModelName: 'PACSPLUS desktop viewer',
    ContentCreatorName: safeUser(user),
    CompletionFlag: 'PARTIAL',
    VerificationFlag: 'UNVERIFIED',
    PreliminaryFlag: 'PRELIMINARY',
  };
}

// ── Annotations (SR) ─────────────────────────────────────────────────────────

type Annotation = ToolTypes.Annotation & { metadata: Record<string, unknown>; data: Record<string, unknown> };

interface SrAdapters {
  MeasurementReport: {
    measurementAdapterByToolType: Map<string, unknown>;
    generateReport(toolState: unknown, provider: unknown, options: Record<string, unknown>): { dataset: Dataset };
    generateToolState(dataset: unknown, map: Record<string, string>, provider: unknown, hooks: unknown): Record<string, { annotation: Annotation }[]>;
  };
}
const sr = (): SrAdapters => adaptersSR.Cornerstone3D as unknown as SrAdapters;

/** Tool names that can be written as SR measurements: the viewer's drawing tools that have an adapter. */
export function persistableTools(): Set<string> {
  const adapters = sr().MeasurementReport.measurementAdapterByToolType;
  return new Set(ANNOTATION_TOOLS.filter((t) => adapters.has(t)));
}

const imageIdsOf = (exam: ViewExam): Map<string, ViewImage> =>
  new Map(exam.series.flatMap((s) => s.images.map((i) => [i.imageId, i] as const)));

export interface BuiltDocument {
  bytes: Uint8Array;
  sopUid: string;
  /** Annotations written, and drawn ones left out (a tool without an SR form, or on an image outside this exam). */
  count: number;
  skipped: number;
}

/** Writes the exam's annotations as one SR document. `annotations` is everything on screen; the rest is filtered here. */
export function buildAnnotationDocument(exam: ViewExam, annotations: Annotation[], user: string, seriesUid: string, now = new Date()): BuiltDocument {
  if (!isValidUid(seriesUid)) throw new Error('Invalid series UID.');
  const ids = imageIdsOf(exam);
  const tools = persistableTools();
  const toolState: Record<string, Record<string, { data: Annotation[] }>> = {};
  let count = 0;
  for (const a of annotations) {
    const imageId = a.metadata?.['referencedImageId'] as string | undefined;
    const toolName = a.metadata?.['toolName'] as string | undefined;
    if (!imageId || !toolName || !ids.has(imageId) || !tools.has(toolName)) continue;
    if (count >= MAX_ANNOTATIONS) throw new Error(`Only ${MAX_ANNOTATIONS} annotations can be saved per exam.`);
    ((toolState[imageId] ??= {})[toolName] ??= { data: [] }).data.push(a);
    count++;
  }
  if (!count) {
    // An empty report still needs an image to derive its patient/study header from.
    const first = exam.series[0]?.images[0];
    if (!first) throw new Error('This exam has no images.');
    toolState[first.imageId] = {};
  }
  const report = sr().MeasurementReport.generateReport(toolState, metaData, {});
  const dataset = report.dataset;
  Object.assign(dataset, documentHeader('sr', exam, user, seriesUid, now));
  dataset['SOPClassUID'] = dataset['SOPClassUID'] ?? SR_SOP_CLASSES[0];
  return { bytes: toBytes(dataset), sopUid: String(dataset['SOPInstanceUID']), count, skipped: annotations.length - count };
}

export interface ParsedAnnotations {
  annotations: Annotation[];
  /** Entries in the document that were dropped as invalid or not referring to this exam. */
  rejected: number;
}

/** Reads an SR written by {@link buildAnnotationDocument}; throws on anything that is not such a document for this exam. */
export function parseAnnotationDocument(bytes: Uint8Array, exam: ViewExam): ParsedAnnotations {
  if (!bytes.byteLength || bytes.byteLength > MAX_DOC_BYTES) throw new Error('The stored annotations are missing or too large.');
  const file = dcm.DicomMessage.readFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const ds = dcm.DicomMetaDictionary.naturalizeDataset(file.dict);
  if (!SR_SOP_CLASSES.includes(String(ds['SOPClassUID'])) || ds['Modality'] !== 'SR') throw new Error('The stored annotations are not a Structured Report.');
  if (ds['StudyInstanceUID'] !== exam.studyUid) throw new Error('The stored annotations belong to a different exam.');
  if (ds['Manufacturer'] !== MANUFACTURER) throw new Error('The stored annotations were not written by this viewer.');

  const ids = imageIdsOf(exam);
  const bySop: Record<string, string> = {};
  for (const [id, img] of ids) bySop[`${img.sopUid}:${frameOf(id)}`] = id;
  const tools = persistableTools();

  const restored = sr().MeasurementReport.generateToolState(ds, bySop, metaData, {});
  const annotations: Annotation[] = [];
  let rejected = 0;
  for (const [toolName, items] of Object.entries(restored)) {
    for (const item of items ?? []) {
      const a = item?.annotation;
      if (annotations.length >= MAX_ANNOTATIONS) { rejected++; continue; }
      if (!a || !tools.has(toolName) || !sanitiseRestored(a, toolName, ids)) { rejected++; continue; }
      annotations.push(a);
    }
  }
  return { annotations, rejected };
}

/** Validates and normalises one restored annotation in place; false when it must be dropped. */
function sanitiseRestored(a: Annotation, toolName: string, ids: Map<string, ViewImage>): boolean {
  const imageId = a.metadata?.['referencedImageId'];
  if (typeof imageId !== 'string' || !ids.has(imageId)) return false;
  const points = (a.data?.['handles'] as { points?: unknown } | undefined)?.points;
  if (!Array.isArray(points) || points.length === 0 || points.length > 4096) return false;
  if (!points.every((p) => Array.isArray(p) && p.length === 3 && p.every((v) => typeof v === 'number' && Number.isFinite(v)))) return false;
  a.metadata['toolName'] = toolName;
  // Drop the stored statistics: Cornerstone recomputes them from the geometry and this session's calibration.
  a.data['cachedStats'] = {};
  a.invalidated = true;
  a.isLocked = false;
  a.isVisible = true;
  a.highlighted = false;
  if (typeof a.data['text'] === 'string') a.data['text'] = cleanText(a.data['text']);
  if (typeof a.data['label'] === 'string') a.data['label'] = cleanText(a.data['label']);
  return true;
}

/** Free text from a document: printable characters only, bounded. It is drawn on a canvas, never inserted as HTML. */
export function cleanText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, MAX_TEXT);
}

// ── Key images (KO) ──────────────────────────────────────────────────────────

/** Writes the key images (SOP Instance UIDs of the exam) as one Key Object Selection document. */
export function buildKeyImageDocument(exam: ViewExam, sopUids: string[], user: string, seriesUid: string, now = new Date()): BuiltDocument {
  if (!isValidUid(seriesUid)) throw new Error('Invalid series UID.');
  if (sopUids.length > MAX_KEY_IMAGES) throw new Error(`Only ${MAX_KEY_IMAGES} key images can be saved per exam.`);
  const wanted = new Set(sopUids);
  const refs: { sop: string; cls: string; series: string }[] = [];
  const seen = new Set<string>();
  for (const s of exam.series) {
    for (const i of s.images) {
      if (!wanted.has(i.sopUid) || seen.has(i.sopUid)) continue;
      const cls = i.meta ? String((dcm.DicomMetaDictionary.naturalizeDataset(i.meta) as Record<string, unknown>)['SOPClassUID'] ?? '') : '';
      if (!isValidUid(cls)) continue;
      seen.add(i.sopUid);
      refs.push({ sop: i.sopUid, cls, series: s.seriesUid });
    }
  }
  const bySeries = new Map<string, { ReferencedSOPClassUID: string; ReferencedSOPInstanceUID: string }[]>();
  for (const r of refs) (bySeries.get(r.series) ?? bySeries.set(r.series, []).get(r.series)!).push({ ReferencedSOPClassUID: r.cls, ReferencedSOPInstanceUID: r.sop });
  const dataset: Dataset = {
    ...documentHeader('ko', exam, user, seriesUid, now),
    SOPClassUID: KO_SOP_CLASS,
    ValueType: 'CONTAINER',
    ContinuityOfContent: 'SEPARATE',
    ConceptNameCodeSequence: [{ CodeValue: '113000', CodingSchemeDesignator: 'DCM', CodeMeaning: 'Of Interest' }],
    ContentTemplateSequence: [{ MappingResource: 'DCMR', TemplateIdentifier: '2010' }],
    ReferencedRequestSequence: [],
    CurrentRequestedProcedureEvidenceSequence: [{
      StudyInstanceUID: exam.studyUid,
      ReferencedSeriesSequence: [...bySeries].map(([SeriesInstanceUID, ReferencedSOPSequence]) => ({ SeriesInstanceUID, ReferencedSOPSequence })),
    }],
    ContentSequence: refs.map((r) => ({
      RelationshipType: 'CONTAINS', ValueType: 'IMAGE',
      ReferencedSOPSequence: [{ ReferencedSOPClassUID: r.cls, ReferencedSOPInstanceUID: r.sop }],
    })),
    _meta: { TransferSyntaxUID: { Value: ['1.2.840.10008.1.2.1'], vr: 'UI' } },
  };
  return { bytes: toBytes(dataset), sopUid: String(dataset['SOPInstanceUID']), count: refs.length, skipped: sopUids.length - refs.length };
}

/** Reads a Key Object Selection document and returns the SOP Instance UIDs of this exam it selects. */
export function parseKeyImageDocument(bytes: Uint8Array, exam: ViewExam): string[] {
  if (!bytes.byteLength || bytes.byteLength > MAX_DOC_BYTES) throw new Error('The stored key images are missing or too large.');
  const file = dcm.DicomMessage.readFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const ds = dcm.DicomMetaDictionary.naturalizeDataset(file.dict);
  if (ds['SOPClassUID'] !== KO_SOP_CLASS || ds['Modality'] !== 'KO') throw new Error('The stored key images are not a Key Object Selection.');
  if (ds['StudyInstanceUID'] !== exam.studyUid) throw new Error('The stored key images belong to a different exam.');
  if (ds['Manufacturer'] !== MANUFACTURER) throw new Error('The stored key images were not written by this viewer.');
  const known = new Set(exam.series.flatMap((s) => s.images.map((i) => i.sopUid)));
  const items = ([] as Record<string, unknown>[]).concat((ds['ContentSequence'] as Record<string, unknown>[] | Record<string, unknown> | undefined) ?? []);
  const out = new Set<string>();
  for (const it of items) {
    if (it['ValueType'] !== 'IMAGE') continue;
    const ref = ([] as Record<string, unknown>[]).concat((it['ReferencedSOPSequence'] as Record<string, unknown>[] | Record<string, unknown> | undefined) ?? [])[0];
    const uid = ref?.['ReferencedSOPInstanceUID'];
    if (typeof uid === 'string' && isValidUid(uid) && known.has(uid) && out.size < MAX_KEY_IMAGES) out.add(uid);
  }
  return [...out];
}
