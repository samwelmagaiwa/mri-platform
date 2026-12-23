/**
 * Batch Import: sends the DICOM files of a folder on this computer to the PACS (the API's /upload/batch, which hands them
 * to Orthanc). The same job as PACSPLUS's Batch Import, minus its editing of patient fields while importing (a study that
 * needs a corrected patient is fixed afterwards with Modify Exam).
 *
 * Everything here is free of Angular and of the network: the folder and the server arrive as `ImportPorts`, so the
 * rules (what is skipped, how files are grouped, what each answer means) are tested without either.
 */
import { isTransientFailure } from '../viewer/slice-retry';

/** The desktop app's proxy refuses a request body above 64 MiB; a batch stays well inside it. */
export const MAX_BATCH_BYTES = 32 * 1024 * 1024;
export const MAX_BATCH_FILES = 40;
/** A single file must fit in one request, so larger ones (multi-frame exports of hundreds of MB) cannot be sent from here. */
export const MAX_FILE_BYTES = 60 * 1024 * 1024;
/** Whole transient failures (busy or throttled server) are retried this many times per batch. */
export const UPLOAD_ATTEMPTS = 4;
/** This many batches in a row refused by the server and the import stops instead of grinding through the folder. */
export const MAX_FAILED_BATCHES_IN_A_ROW = 3;

/** Files that are never DICOM images, left alone without being read. DICOM files usually have no extension at all. */
const NOT_DICOM = /\.(jpe?g|png|gif|bmp|tiff?|txt|xml|html?|pdf|exe|dll|ini|log|json|csv|docx?|xlsx?|pptx?|mp4|avi|mov|db|lnk|bat|cmd|js|css|md)$/i;
const NOT_AN_IMAGE_NAMES = /(^|\/)(dicomdir|thumbs\.db|desktop\.ini|\.ds_store|autorun\.inf)$/i;

export type ImportStatus =
  | 'queued' | 'imported' | 'duplicate' | 'mixed' | 'rejected' | 'notDicom' | 'tooLarge' | 'unreadable' | 'failed';

export interface ImportRow {
  relPath: string;
  size: number;
  status: ImportStatus;
  /** The server's or the system's own words, when there are any (not translated). */
  detail?: string;
}

export interface FolderFileInfo { relPath: string; size: number }

export interface UploadResult { uploaded: number; duplicates: number; invalid: number; errors: string[] }

export interface UploadPart { name: string; bytes: ArrayBuffer }

export interface ImportPorts {
  /** The first `n` bytes of a file (all of it when shorter). */
  head(relPath: string, n: number): Promise<ArrayBuffer>;
  read(relPath: string): Promise<ArrayBuffer>;
  upload(parts: UploadPart[], signal: AbortSignal): Promise<UploadResult>;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

export interface ImportOptions {
  recursive: boolean;
}

export interface ImportSummary {
  imported: number;
  duplicate: number;
  /** Not DICOM, too large, rejected by the server or unreadable. */
  skipped: number;
  failed: number;
  stopped: boolean;
  /** Set when the import gave up because the server kept refusing. */
  gaveUp: string | null;
}

/** True for a file worth looking at: not an obvious non-image and not DICOMDIR (a directory record, not an image). */
export function isCandidate(relPath: string): boolean {
  return !NOT_DICOM.test(relPath) && !NOT_AN_IMAGE_NAMES.test(relPath);
}

/** A DICOM file has "DICM" at byte 128, after a 128-byte preamble. */
export function hasDicomMagic(head: ArrayBuffer): boolean {
  if (head.byteLength < 132) return false;
  const b = new Uint8Array(head, 128, 4);
  return b[0] === 0x44 && b[1] === 0x49 && b[2] === 0x43 && b[3] === 0x4d;
}

/** The files to look at, depending on whether sub-folders count. */
export function selectFiles(files: readonly FolderFileInfo[], opts: ImportOptions): FolderFileInfo[] {
  return files.filter((f) => (opts.recursive || !f.relPath.includes('/')) && isCandidate(f.relPath));
}

/** Groups files in order into batches that stay inside the file-count and byte limits. A file bigger than the byte limit is its own batch. */
export function planBatches<T extends { size: number }>(items: readonly T[]): T[][] {
  const batches: T[][] = [];
  let cur: T[] = [];
  let bytes = 0;
  for (const it of items) {
    if (cur.length && (cur.length >= MAX_BATCH_FILES || bytes + it.size > MAX_BATCH_BYTES)) {
      batches.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(it);
    bytes += it.size;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/** The name a file is sent under: no path, so folder names (often patient names) never leave this computer. */
export const partName = (index: number): string => `f${index}.dcm`;

/**
 * The server passes Orthanc's whole JSON error through ("PACS error: 400 Bad Request: {<EOL>?"Details" : "Unsupported value
 * representation encountered: ag", ...}"). The reader needs only the reason.
 */
export function shortReason(text: string): string {
  const details = /"Details"\s*:\s*"([^"]{1,200})"/.exec(text);
  if (details) return details[1];
  return text.replace(/<EOL>\??/g, ' ').replace(/\s+/g, ' ').replace(/^PACS error:\s*/, '').trim().slice(0, 160);
}

/**
 * What the server's answer to one batch means for each of its `count` files.
 * The server names the files it rejects (`f3.dcm: reason`); for the rest it gives only counts, so a mix of new and
 * already-stored files cannot be told apart per file and is shown as such.
 */
export function classifyBatch(count: number, result: UploadResult): { status: ImportStatus; detail?: string }[] {
  const rejected = new Map<number, string>();
  for (const e of result.errors ?? []) {
    const m = /^f(\d+)\.dcm: (.*)$/s.exec(e);
    if (m && Number(m[1]) < count) rejected.set(Number(m[1]), shortReason(m[2]));
  }
  const accepted = count - rejected.size;
  let rest: ImportStatus;
  if (result.uploaded > 0 && result.duplicates > 0) rest = 'mixed';
  else if (result.uploaded > 0) rest = 'imported';
  else if (result.duplicates > 0) rest = 'duplicate';
  else rest = accepted > 0 ? 'failed' : 'rejected';
  return Array.from({ length: count }, (_, i) =>
    rejected.has(i) ? { status: 'rejected' as const, detail: rejected.get(i) } : rest === 'failed' ? { status: rest, detail: 'The server stored nothing.' } : { status: rest });
}

/** An HTTP failure's status and the server's own message, for the result list. */
function describe(e: unknown): string {
  const err = e as { status?: number; error?: { error?: string; message?: string }; message?: string };
  const msg = err?.error?.error ?? err?.error?.message ?? err?.message ?? '';
  return `${err?.status ? `HTTP ${err.status} ` : ''}${String(msg).slice(0, 200)}`.trim();
}

/**
 * Imports the files in order, batch by batch, calling `onUpdate` with the rows that changed (in groups, so a big folder
 * does not redraw the list per file) and a copy of the running total. Stops when `signal` aborts: between files and
 * batches, and in a request in flight.
 */
export async function runBatchImport(
  files: readonly FolderFileInfo[],
  opts: ImportOptions,
  ports: ImportPorts,
  signal: AbortSignal,
  onUpdate: (changes: { row: ImportRow; at: number }[], summary: ImportSummary) => void,
): Promise<{ rows: ImportRow[]; summary: ImportSummary }> {
  const chosen = selectFiles(files, opts);
  const rows: ImportRow[] = chosen.map((f) => ({ relPath: f.relPath, size: f.size, status: 'queued' }));
  const summary: ImportSummary = { imported: 0, duplicate: 0, skipped: 0, failed: 0, stopped: false, gaveUp: null };
  let pending: { row: ImportRow; at: number }[] = [];

  const flush = (): void => {
    onUpdate(pending, { ...summary });
    pending = [];
  };
  const settle = (at: number, status: ImportStatus, detail?: string): void => {
    rows[at] = { ...rows[at], status, detail };
    if (status === 'imported' || status === 'mixed') summary.imported++;
    else if (status === 'duplicate') summary.duplicate++;
    else if (status === 'failed') summary.failed++;
    else summary.skipped++;
    pending.push({ row: rows[at], at });
  };

  // 1. Look at each file: obvious non-DICOM and oversize files never go further.
  const valid: { at: number; relPath: string; size: number }[] = [];
  for (let at = 0; at < rows.length && !signal.aborted; at++) {
    const row = rows[at];
    if (row.size > MAX_FILE_BYTES) {
      settle(at, 'tooLarge');
    } else {
      try {
        if (hasDicomMagic(await ports.head(row.relPath, 132))) valid.push({ at, relPath: row.relPath, size: row.size });
        else settle(at, 'notDicom');
      } catch {
        settle(at, 'unreadable');
      }
    }
    if ((at + 1) % 100 === 0) flush();
  }
  flush();

  // 2. Send the DICOM files in batches.
  let failedInARow = 0;
  for (const batch of planBatches(valid)) {
    if (signal.aborted) break;
    const parts: UploadPart[] = [];
    const readable: typeof batch = [];
    for (const f of batch) {
      if (signal.aborted) break;
      try {
        parts.push({ name: partName(readable.length), bytes: await ports.read(f.relPath) });
        readable.push(f);
      } catch {
        settle(f.at, 'unreadable');
      }
    }
    if (signal.aborted) break;
    if (!readable.length) {
      flush();
      continue;
    }

    let result: UploadResult | null = null;
    let failure = '';
    for (let attempt = 0; attempt < UPLOAD_ATTEMPTS && !signal.aborted; attempt++) {
      try {
        result = await ports.upload(parts, signal);
        break;
      } catch (e) {
        failure = describe(e);
        if (signal.aborted || !isTransientFailure(e) || attempt + 1 >= UPLOAD_ATTEMPTS) break;
        await ports.sleep(2000 * 2 ** attempt, signal).catch(() => undefined);
      }
    }
    // A Stop that arrives while a request is on its way does not throw away an answer that came back: those files are stored.
    if (!result && signal.aborted) break;

    if (!result) {
      readable.forEach((f) => settle(f.at, 'failed', failure));
      flush();
      if (++failedInARow >= MAX_FAILED_BATCHES_IN_A_ROW) {
        summary.gaveUp = failure || 'The server did not accept the files.';
        break;
      }
      continue;
    }
    failedInARow = 0;
    const verdicts = classifyBatch(readable.length, result);
    readable.forEach((f, i) => settle(f.at, verdicts[i].status, verdicts[i].detail));
    flush();
  }

  summary.stopped = signal.aborted;
  flush();
  return { rows, summary };
}
