/**
 * Folder/file handles. The renderer never sees a disk path: after the user picks a location in a
 * native dialog it receives an opaque id, and every later read/write is resolved against that
 * location's root with traversal and symlink checks.
 */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { FolderListing } from '../shared/desktop-api';
import { safeRelPath } from './security';

export interface Handle {
  id: string;
  root: string;
  /** Display name only (last path segment). */
  name: string;
  writable: boolean;
  /** For picked files: the exact relative names that may be read. */
  files?: ReadonlySet<string>;
}

export class UserError extends Error {}

const MAX_HANDLES = 64;
export const MAX_LIST_FILES = 200_000;
const MAX_LIST_DEPTH = 8;
export const MAX_READ_BYTES = 512 * 1024 * 1024;
export const MAX_WRITE_BYTES = 1024 * 1024 * 1024;
/** Upper bound for one `readHeadInside` call: DICOM headers (even with big private tags) fit well inside it. */
export const MAX_HEAD_BYTES = 2 * 1024 * 1024;

export class HandleRegistry {
  private readonly map = new Map<string, Handle>();

  add(root: string, opts: { writable: boolean; files?: string[] }): Handle {
    const resolved = path.resolve(root);
    const handle: Handle = {
      id: randomUUID(),
      root: resolved,
      name: path.basename(resolved) || resolved,
      writable: opts.writable,
      files: opts.files ? new Set(opts.files) : undefined,
    };
    this.map.set(handle.id, handle);
    if (this.map.size > MAX_HANDLES) {
      const oldest = this.map.keys().next().value as string;
      this.map.delete(oldest);
    }
    return handle;
  }

  get(id: unknown): Handle | null {
    return typeof id === 'string' ? (this.map.get(id) ?? null) : null;
  }
}

/** Resolves `rel` below the handle root and proves (through realpath) that no symlink leaves it. */
export async function resolveForRead(h: Handle, rel: string): Promise<string> {
  const segs = safeRelPath(rel);
  if (!segs) throw new UserError('That file name is not allowed.');
  if (h.files && !h.files.has(segs.join('/'))) throw new UserError('That file was not selected.');
  const abs = path.join(h.root, ...segs);
  let real: string;
  let realRoot: string;
  try {
    [real, realRoot] = await Promise.all([fs.promises.realpath(abs), fs.promises.realpath(h.root)]);
  } catch {
    throw new UserError('The file could not be found.');
  }
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new UserError('That file is outside the selected folder.');
  const st = await fs.promises.stat(real);
  if (!st.isFile()) throw new UserError('That is not a file.');
  return real;
}

export async function readInside(h: Handle, rel: string, maxBytes = MAX_READ_BYTES): Promise<Buffer> {
  const abs = await resolveForRead(h, rel);
  const st = await fs.promises.stat(abs);
  if (st.size > maxBytes) throw new UserError('The file is too large.');
  return fs.promises.readFile(abs);
}

/** A byte count for `readHeadInside`: a whole number from 1 up to MAX_HEAD_BYTES, anything else is refused. */
export function validHeadBytes(v: unknown): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1 || v > MAX_HEAD_BYTES) throw new UserError('Invalid argument.');
  return v;
}

/**
 * Reads at most the first `maxBytes` of a file (less when the file is shorter). Used to scan DICOM headers without
 * pulling whole images through the renderer. The same traversal and symlink checks as `readInside` apply.
 */
export async function readHeadInside(h: Handle, rel: string, maxBytes: number): Promise<Buffer> {
  const want = validHeadBytes(maxBytes);
  const abs = await resolveForRead(h, rel);
  const file = await fs.promises.open(abs, 'r');
  try {
    const size = (await file.stat()).size;
    const buf = Buffer.allocUnsafe(Math.min(want, size));
    let filled = 0;
    while (filled < buf.length) {
      const { bytesRead } = await file.read(buf, filled, buf.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return filled === buf.length ? buf : buf.subarray(0, filled);
  } finally {
    await file.close();
  }
}

/** Creates the directories of a write target one level at a time, refusing symlinks and reparse points. */
async function ensureDirs(root: string, segs: string[]): Promise<string> {
  let cur = root;
  for (const seg of segs) {
    cur = path.join(cur, seg);
    try {
      const st = await fs.promises.lstat(cur);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new UserError('The destination folder is not usable.');
    } catch (e) {
      if (e instanceof UserError) throw e;
      await fs.promises.mkdir(cur);
    }
  }
  return cur;
}

/** The absolute destination for a write, with all parent directories created safely. */
export async function prepareWrite(h: Handle, rel: string): Promise<string> {
  if (!h.writable) throw new UserError('This folder was not opened for writing.');
  const segs = safeRelPath(rel);
  if (!segs) throw new UserError('That file name is not allowed.');
  const rootStat = await fs.promises.stat(h.root).catch(() => null);
  if (!rootStat?.isDirectory()) throw new UserError('The destination folder no longer exists.');
  const dir = await ensureDirs(h.root, segs.slice(0, -1));
  const target = path.join(dir, segs[segs.length - 1]);
  const existing = await fs.promises.lstat(target).catch(() => null);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) throw new UserError('The destination file is not usable.');
  return target;
}

export async function writeInside(h: Handle, rel: string, data: Uint8Array, maxBytes = MAX_WRITE_BYTES): Promise<void> {
  if (data.byteLength > maxBytes) throw new UserError('The file is too large.');
  const target = await prepareWrite(h, rel);
  await fs.promises.writeFile(target, data, { flag: 'w' });
}

/** Lists the files below a handle (symlinks are skipped), with a hard cap on count and depth. */
export async function listFolder(h: Handle): Promise<FolderListing> {
  if (h.files) {
    const files = [];
    for (const rel of h.files) {
      const st = await fs.promises.stat(path.join(h.root, rel)).catch(() => null);
      if (st?.isFile()) files.push({ relPath: rel, size: st.size });
    }
    return { files, truncated: false };
  }
  const files: FolderListing['files'] = [];
  let truncated = false;

  async function walk(dir: string, rel: string, depth: number): Promise<void> {
    if (truncated) return;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < MAX_LIST_DEPTH) await walk(path.join(dir, e.name), childRel, depth + 1);
      } else if (e.isFile()) {
        if (files.length >= MAX_LIST_FILES) {
          truncated = true;
          return;
        }
        const st = await fs.promises.stat(path.join(dir, e.name)).catch(() => null);
        if (st) files.push({ relPath: childRel, size: st.size });
      }
    }
  }

  await walk(h.root, '', 0);
  return { files, truncated };
}
