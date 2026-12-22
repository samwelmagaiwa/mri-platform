import * as dicomParser from 'dicom-parser';
import { CdImage, CdPatient, CdSeries, CdStudy } from './dicomdir';
import { isValidUid } from './dicom-json';
import { NON_IMAGE_MODALITIES } from '../viewer/reading-docs';

/**
 * Finds the exams in a folder of loose DICOM files (no DICOMDIR): a USB stick, a folder exported by another viewer.
 *
 * Only the *header* of each file is read, never the pixels. Everything in a file is untrusted, so every value that is
 * kept is checked (UIDs, dates, numbers) or reduced to printable text of a bounded length before it reaches the UI
 * or the exam model. The scan is bounded in file count, reads in flight and bytes per file, and it can be cancelled.
 */

/** Reads the first `maxBytes` of a file of the picked folder (all of it when shorter). */
export type HeadReader = (relPath: string, maxBytes: number) => Promise<ArrayBuffer>;

/** What one readable image file says about itself. */
export interface InstanceInfo {
  sopUid: string;
  studyUid: string;
  seriesUid: string;
  patientId: string;
  patientName: string;
  sex: string;
  birthDate: string;
  studyDate: string;
  studyTime: string;
  studyDescription: string;
  accession: string;
  seriesNumber: number;
  seriesDescription: string;
  modality: string;
  instanceNumber: number;
  frames: number;
}

export type HeaderResult =
  | { kind: 'image'; info: InstanceInfo }
  /** A valid DICOM object with nothing to display (report, key object, segmentation, no pixel data). */
  | { kind: 'not-image' }
  /** The header runs past the bytes given: read more. */
  | { kind: 'incomplete' }
  /** Not DICOM, or damaged, or missing / breaking a required attribute. */
  | { kind: 'invalid' };

export interface ScanOptions {
  signal?: AbortSignal;
  /** Called with (files read, files to read), at most every few dozen files and once at the end. */
  onProgress?: (done: number, total: number) => void;
}

export interface ScanResult {
  patients: CdPatient[];
  /** Files that were read (after the cheap name / size filter). */
  scanned: number;
  /** Files read but not shown: not DICOM images, unreadable, duplicates, or belonging to another patient. */
  skipped: number;
  /** The part of `skipped` that has another patient's ID under the same study UID. */
  conflicts: number;
  /** More files than MAX_SCAN_FILES: only the first ones (by path) were read. */
  truncated: boolean;
}

export const MAX_SCAN_FILES = 30_000;
export const MAX_FRAMES = 5000;
/** Longest UID the DICOM standard allows. */
const MAX_UID = 64;
/** Reads in flight at the same time. */
export const SCAN_CONCURRENCY = 8;
/** Head sizes tried in turn; a header that still does not fit in the last one is given up on. */
export const HEAD_STEPS: readonly number[] = [64 * 1024, 512 * 1024, 2 * 1024 * 1024];
/** Preamble + prefix + a minimal header: anything smaller cannot be a DICOM image. */
const MIN_DICOM_BYTES = 200;
const PROGRESS_EVERY = 25;

const SKIP_EXTENSION = /\.(?:jpe?g|png|gif|bmp|tiff?|txt|xml|html?|pdf|exe|dll|js|css|json|ini|inf|zip|mp4|avi|url|lnk|log|md)$/i;
const PIXEL_DATA_TAGS = ['x7fe00010', 'x7fe00008', 'x7fe00009'] as const;

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/** Printable text of bounded length: control characters are dropped, ends are trimmed. */
function text(ds: dicomParser.DataSet, tag: string, max: number): string {
  return (ds.string(tag) ?? '').replace(CONTROL_CHARS, '').trim().slice(0, max);
}

/** A whole number within ±1,000,000, else 0 (instance and series numbers are small; this keeps arithmetic safe). */
function smallInt(ds: dicomParser.DataSet, tag: string): number {
  const n = ds.intString(tag);
  return typeof n === 'number' && Number.isSafeInteger(n) && Math.abs(n) <= 1_000_000 ? n : 0;
}

const onlyIf = (value: string, pattern: RegExp): string => (pattern.test(value) ? value : '');

/**
 * Reads what the viewer needs from the first bytes of a file. `final` says no more bytes can be had (the whole file
 * was given, or the largest head size was reached): a header that is still cut off is then invalid, not incomplete.
 */
export function parseInstanceHeader(bytes: Uint8Array, final: boolean): HeaderResult {
  if (bytes.length < 132 || bytes[128] !== 0x44 || bytes[129] !== 0x49 || bytes[130] !== 0x43 || bytes[131] !== 0x4d) {
    return { kind: 'invalid' };
  }
  let ds: dicomParser.DataSet;
  try {
    ds = dicomParser.parseDicom(bytes, { untilTag: 'x7fe00010' });
  } catch {
    return { kind: reachedEnd(final) };
  }
  // Tags are stored in ascending order: once the pixel data element is seen, every attribute below it is here.
  const hasPixels = PIXEL_DATA_TAGS.some((t) => ds.elements[t] !== undefined);
  if (!hasPixels) return { kind: final ? 'not-image' : 'incomplete' };

  const modality = text(ds, 'x00080060', 16).toUpperCase();
  if (NON_IMAGE_MODALITIES.has(modality)) return { kind: 'not-image' };

  // One character over the limit is read on purpose: cutting a too-long UID to 64 would turn it into another, valid one.
  const sopUid = text(ds, 'x00080018', MAX_UID + 1);
  const studyUid = text(ds, 'x0020000d', MAX_UID + 1);
  const seriesUid = text(ds, 'x0020000e', MAX_UID + 1);
  if (!isValidUid(sopUid) || !isValidUid(studyUid) || !isValidUid(seriesUid)) return { kind: 'invalid' };

  const rows = ds.uint16('x00280010');
  const columns = ds.uint16('x00280011');
  if (!rows || !columns) return { kind: 'invalid' };

  // Absent means one frame; present but not a sensible whole number means the file is damaged.
  const frames = ds.intString('x00280008') ?? 1;
  if (!Number.isSafeInteger(frames) || frames < 1 || frames > MAX_FRAMES) return { kind: 'invalid' };

  return {
    kind: 'image',
    info: {
      sopUid, studyUid, seriesUid,
      patientId: text(ds, 'x00100020', 64),
      patientName: text(ds, 'x00100010', 128),
      sex: onlyIf(text(ds, 'x00100040', 1).toUpperCase(), /^[MFO]$/),
      birthDate: onlyIf(text(ds, 'x00100030', 8), /^\d{8}$/),
      studyDate: onlyIf(text(ds, 'x00080020', 8), /^\d{8}$/),
      studyTime: onlyIf(text(ds, 'x00080030', 16), /^\d{2,6}(\.\d{1,6})?$/),
      studyDescription: text(ds, 'x00081030', 128),
      accession: text(ds, 'x00080050', 64),
      seriesNumber: smallInt(ds, 'x00200011'),
      seriesDescription: text(ds, 'x0008103e', 128),
      modality: /^[A-Z]{1,16}$/.test(modality) ? modality : 'OT',
      instanceNumber: smallInt(ds, 'x00200013'),
      frames,
    },
  };
}

const reachedEnd = (final: boolean): 'invalid' | 'incomplete' => (final ? 'invalid' : 'incomplete');

/** Reads one file's header, taking a larger head only when the header does not fit in the smaller one. */
export async function readInstance(relPath: string, read: HeadReader): Promise<HeaderResult> {
  for (let i = 0; i < HEAD_STEPS.length; i++) {
    const want = HEAD_STEPS[i];
    const bytes = new Uint8Array(await read(relPath, want));
    const wholeFile = bytes.length < want;
    const result = parseInstanceHeader(bytes, wholeFile || i === HEAD_STEPS.length - 1);
    if (result.kind !== 'incomplete') return result;
  }
  return { kind: 'invalid' };
}

const collator = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Groups the readable images into patient / study / series. A study UID belongs to the patient of the first file
 * that carries it; a file with the same study UID but another patient ID is left out (never mixed into the study),
 * and so is a second file with the same SOP instance UID in a series.
 */
export function groupInstances(items: readonly { relPath: string; info: InstanceInfo }[]): { patients: CdPatient[]; dropped: number; conflicts: number } {
  const sorted = [...items].sort((a, b) => collator(a.relPath, b.relPath));
  const patients = new Map<string, CdPatient>();
  const studies = new Map<string, { study: CdStudy; patientKey: string; series: Map<string, { series: CdSeries; sops: Set<string> }> }>();
  let dropped = 0;
  let conflicts = 0;

  for (const { relPath, info } of sorted) {
    const patientKey = info.patientId || info.patientName;
    let entry = studies.get(info.studyUid);
    if (!entry) {
      let patient = patients.get(patientKey);
      if (!patient) {
        patient = { id: info.patientId, name: info.patientName, sex: info.sex, birthDate: info.birthDate, studies: [] };
        patients.set(patientKey, patient);
      }
      const study: CdStudy = {
        uid: info.studyUid, date: info.studyDate, time: info.studyTime, description: info.studyDescription, accession: info.accession, series: [],
      };
      patient.studies.push(study);
      entry = { study, patientKey, series: new Map() };
      studies.set(info.studyUid, entry);
    } else if (entry.patientKey !== patientKey) {
      dropped++;
      conflicts++;
      continue;
    }

    let se = entry.series.get(info.seriesUid);
    if (!se) {
      const series: CdSeries = { uid: info.seriesUid, number: info.seriesNumber, modality: info.modality, description: info.seriesDescription, images: [] };
      entry.study.series.push(series);
      se = { series, sops: new Set() };
      entry.series.set(info.seriesUid, se);
    }
    if (se.sops.has(info.sopUid)) { dropped++; continue; }
    se.sops.add(info.sopUid);
    const image: CdImage = { relPath, sopUid: info.sopUid, instanceNumber: info.instanceNumber };
    if (info.frames > 1) image.frames = info.frames;
    se.series.images.push(image);
  }

  const result = [...patients.values()];
  for (const p of result) {
    for (const s of p.studies) {
      s.series.sort((a, b) => a.number - b.number || collator(a.uid, b.uid));
      for (const se of s.series) se.images.sort((a, b) => a.instanceNumber - b.instanceNumber || collator(a.relPath, b.relPath));
    }
    p.studies.sort((a, b) => collator(b.date, a.date) || collator(a.uid, b.uid));
  }
  result.sort((a, b) => collator(a.name.toLowerCase(), b.name.toLowerCase()) || collator(a.id, b.id));
  return { patients: result, dropped, conflicts };
}

async function runPool<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const cancelled = (): Error => new DOMException('The scan was cancelled.', 'AbortError');

export function isCancelled(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}

/**
 * Reads the headers of the files in a listing and returns the exams found. Files that cannot be read are counted,
 * not fatal; when *every* read fails (the folder went away, the bridge is broken) the failure is thrown instead.
 */
export async function scanLooseFiles(files: readonly { relPath: string; size: number }[], read: HeadReader, opts: ScanOptions = {}): Promise<ScanResult> {
  const candidates = files
    .filter((f) => f.size >= MIN_DICOM_BYTES && !SKIP_EXTENSION.test(f.relPath) && !/(^|\/)dicomdir$/i.test(f.relPath))
    .map((f) => f.relPath)
    .sort(collator);
  const truncated = candidates.length > MAX_SCAN_FILES;
  const todo = truncated ? candidates.slice(0, MAX_SCAN_FILES) : candidates;

  const images: { relPath: string; info: InstanceInfo }[] = [];
  let unusable = 0;
  let readFailures = 0;
  let lastError: unknown;
  let done = 0;

  await runPool(todo, SCAN_CONCURRENCY, async (relPath) => {
    if (opts.signal?.aborted) throw cancelled();
    try {
      const r = await readInstance(relPath, read);
      if (r.kind === 'image') images.push({ relPath, info: r.info });
      else unusable++;
    } catch (e) {
      if (opts.signal?.aborted) throw cancelled();
      readFailures++;
      lastError = e;
    }
    done++;
    if (opts.onProgress && (done % PROGRESS_EVERY === 0 || done === todo.length)) opts.onProgress(done, todo.length);
  });
  if (opts.signal?.aborted) throw cancelled();
  if (todo.length > 0 && readFailures === todo.length) throw lastError instanceof Error ? lastError : new Error('The files could not be read.');

  const grouped = groupInstances(images);
  return {
    patients: grouped.patients,
    scanned: todo.length,
    skipped: unusable + readFailures + grouped.dropped,
    conflicts: grouped.conflicts,
    truncated,
  };
}
