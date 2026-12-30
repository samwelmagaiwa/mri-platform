/**
 * Turns the measurements a radiologist saved in the viewer (a DICOM Structured Report, TID 1500) into plain
 * report text. Only numeric measurements are read — value, unit and the concept name the viewer wrote — never
 * free text from the document, and the document must be this viewer's own SR of this exam.
 */
import { data as dcm } from '@dcmjs-org/dcmjs';
import { MAX_DOC_BYTES, SR_SOP_CLASSES } from '../viewer/reading-docs';

export interface MeasurementLine {
  name: string;
  value: number;
  unit: string;
}

const MAX_LINES = 200;
const MAX_NODES = 20_000;
const MAX_DEPTH = 10;
// Written into saved DICOM objects and matched when they are read back: not the product's display name, so never rename it.
const MANUFACTURER = 'MNH PACS';
/** Units are written into report text, so only plain unit symbols pass. */
const SAFE_UNIT = /^[A-Za-z0-9%µ²³^/ ._-]{1,16}$/;
const SAFE_NAME = /^[\p{L}\p{N} ()/_.,%-]{1,64}$/u;

type Obj = Record<string, unknown>;
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : v && typeof v === 'object' ? [v as Obj] : []);
const code = (seq: unknown, field: 'CodeMeaning' | 'CodeValue'): string => String(arr(seq)[0]?.[field] ?? '');

/** The numeric measurements of an SR document, in document order. Throws on a document that is not this viewer's SR of the exam. */
export function readMeasurements(bytes: Uint8Array, studyUid: string): MeasurementLine[] {
  if (!bytes.byteLength || bytes.byteLength > MAX_DOC_BYTES) throw new Error('The stored measurements are missing or too large.');
  const file = dcm.DicomMessage.readFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const ds = dcm.DicomMetaDictionary.naturalizeDataset(file.dict) as Obj;
  if (!SR_SOP_CLASSES.includes(String(ds['SOPClassUID'])) || ds['Modality'] !== 'SR') throw new Error('The stored measurements are not a Structured Report.');
  if (ds['StudyInstanceUID'] !== studyUid) throw new Error('The stored measurements belong to a different exam.');
  if (ds['Manufacturer'] !== MANUFACTURER) throw new Error('The stored measurements were not written by this viewer.');

  const out: MeasurementLine[] = [];
  let visited = 0;
  const walk = (items: unknown, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    for (const item of arr(items)) {
      if (++visited > MAX_NODES || out.length >= MAX_LINES) return;
      if (item['ValueType'] === 'NUM') {
        const m = arr(item['MeasuredValueSequence'])[0];
        const value = Number(m?.['NumericValue']);
        const name = code(item['ConceptNameCodeSequence'], 'CodeMeaning');
        const unit = code(m?.['MeasurementUnitsCodeSequence'], 'CodeValue') || code(m?.['MeasurementUnitsCodeSequence'], 'CodeMeaning');
        if (Number.isFinite(value) && SAFE_NAME.test(name) && SAFE_UNIT.test(unit)) out.push({ name, value, unit });
      }
      walk(item['ContentSequence'], depth + 1);
    }
  };
  walk(ds['ContentSequence'], 0);
  return out;
}

const round = (v: number) => (Math.round(v * 100) / 100).toString();

/** Report text for the measurements, or '' when there are none. */
export function measurementsText(lines: readonly MeasurementLine[]): string {
  if (!lines.length) return '';
  // One line per measurement, in the order they were stored; the radiologist edits or deletes what is not needed.
  return ['MEASUREMENTS (from the viewer):', ...lines.map((l) => `- ${l.name}: ${round(l.value)} ${l.unit}`.trimEnd())].join('\n');
}
