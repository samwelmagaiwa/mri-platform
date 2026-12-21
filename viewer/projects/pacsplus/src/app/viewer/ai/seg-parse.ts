import { data as dcm } from '@dcmjs-org/dcmjs';
import { cleanText } from '../reading-docs';

/**
 * Reads the AI findings the platform stores as a DICOM Segmentation (SEG, 1.2.840.10008.5.1.4.1.1.66.4) and turns
 * them into a sparse label volume that can be sampled by patient coordinates, so the same mask can be drawn on an
 * axial stack and on reformatted (MPR) planes.
 *
 * The file comes from the server, so everything is validated before it is used: SOP class, size and frame limits,
 * finite geometry, one in-plane origin for all frames (no gantry tilt) and a segment number for every frame.
 */

export const SEG_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.66.4';
export const MAX_SEG_BYTES = 64 * 1024 * 1024;
const MAX_DIM = 4096;
const MAX_FRAMES = 4096;
const MAX_SEGMENTS = 64;
const MAX_LABEL_BYTES = 256 * 1024 * 1024;
const GEOMETRY_TOLERANCE_MM = 0.05;

export interface AiSegment {
  /** Segment Number in the file (1-based). */
  number: number;
  label: string;
  algorithm: string;
  /** AUTOMATIC / SEMIAUTOMATIC / MANUAL */
  origin: string;
  /** Voxels labelled with this segment. */
  voxels: number;
  volumeMm3: number;
  /** Slices that contain the segment, as source SOP Instance UIDs, in patient order. */
  sopUids: string[];
}

interface Slice {
  /** Position along the slice normal (mm). */
  dist: number;
  /** rows × columns, 0 = nothing, otherwise the segment number. */
  labels: Uint8Array;
  sopUid: string;
}

export interface SegMask {
  studyUid: string;
  seriesUid: string;
  sopUid: string;
  frameOfReferenceUid: string;
  rows: number;
  columns: number;
  /** Image Position (Patient) of the first slice: the in-plane origin shared by all slices. */
  origin: [number, number, number];
  /** Direction of increasing column index / row index, and the slice normal. */
  rowCos: [number, number, number];
  colCos: [number, number, number];
  normal: [number, number, number];
  rowSpacing: number;
  columnSpacing: number;
  sliceThickness: number;
  slices: Slice[];
  segments: AiSegment[];
}

type Dict = Record<string, unknown>;
const asArray = <T>(v: unknown): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? (v as T[]) : [v as T]);
/** dcmjs hands single numeric values back as numbers, strings or one-element arrays. */
const asNum = (v: unknown): number => {
  const x = Array.isArray(v) ? v[0] : v;
  return typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN;
};
const vec3 = (v: unknown): [number, number, number] | null => {
  const a = asArray<unknown>(v).map(asNum);
  return a.length === 3 && a.every(Number.isFinite) ? [a[0], a[1], a[2]] : null;
};
const dot = (a: readonly number[], b: readonly number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const first = (v: unknown): Dict | undefined => asArray<Dict>(v)[0];

/** Parses a DICOM Part 10 SEG. Throws with a user-presentable message when it is not usable. */
export function parseSeg(bytes: Uint8Array, studyUid: string): SegMask {
  if (!bytes.byteLength || bytes.byteLength > MAX_SEG_BYTES) throw new Error('The AI findings are missing or too large.');
  const file = dcm.DicomMessage.readFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const ds = dcm.DicomMetaDictionary.naturalizeDataset(file.dict) as Dict;
  if (ds['SOPClassUID'] !== SEG_SOP_CLASS || ds['Modality'] !== 'SEG') throw new Error('The AI findings are not a DICOM segmentation.');
  if (ds['StudyInstanceUID'] !== studyUid) throw new Error('The AI findings belong to a different exam.');

  const rows = asNum(ds['Rows']);
  const columns = asNum(ds['Columns']);
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1 || rows > MAX_DIM || columns > MAX_DIM) throw new Error('The AI findings have an invalid size.');
  const frameCount = asNum(ds['NumberOfFrames'] ?? 1);
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > MAX_FRAMES) throw new Error('The AI findings have an invalid number of frames.');
  if (frameCount * rows * columns > MAX_LABEL_BYTES) throw new Error('The AI findings are too large to display.');

  const type = String(ds['SegmentationType'] ?? '');
  const bitsAllocated = asNum(ds['BitsAllocated']);
  if (!((type === 'BINARY' && bitsAllocated === 1) || (type === 'FRACTIONAL' && bitsAllocated === 8))) throw new Error('This kind of segmentation is not supported.');
  const pixel = asArray<ArrayBuffer>(ds['PixelData'])[0];
  const needed = type === 'BINARY' ? Math.ceil((frameCount * rows * columns) / 8) : frameCount * rows * columns;
  if (!(pixel instanceof ArrayBuffer) || pixel.byteLength < needed) throw new Error('The AI findings contain no usable pixel data.');
  const px = new Uint8Array(pixel);

  const shared = first(ds['SharedFunctionalGroupsSequence']) ?? {};
  const iop = asArray<unknown>(first(shared['PlaneOrientationSequence'])?.['ImageOrientationPatient']).map(asNum);
  if (iop.length !== 6 || !iop.every(Number.isFinite)) throw new Error('The AI findings have no image orientation.');
  const rowCos: [number, number, number] = [iop[0], iop[1], iop[2]];
  const colCos: [number, number, number] = [iop[3], iop[4], iop[5]];
  const normal = cross(rowCos, colCos);
  const measures = first(shared['PixelMeasuresSequence']) ?? {};
  const spacing = asArray<unknown>(measures['PixelSpacing']).map(asNum);
  if (spacing.length !== 2 || !spacing.every((s) => Number.isFinite(s) && s > 0 && s < 100)) throw new Error('The AI findings have no pixel spacing.');
  const thickness = asNum(measures['SliceThickness'] ?? measures['SpacingBetweenSlices'] ?? 1);

  const segments = readSegments(ds['SegmentSequence']);
  const byNumber = new Map(segments.map((s) => [s.number, s]));
  const perFrame = asArray<Dict>(ds['PerFrameFunctionalGroupsSequence']);
  if (perFrame.length !== frameCount) throw new Error('The AI findings are inconsistent (frame count).');

  const frameSize = rows * columns;
  const sliceByDist = new Map<string, Slice>();
  let origin: [number, number, number] | null = null;
  for (let f = 0; f < frameCount; f++) {
    const g = perFrame[f];
    const ipp = vec3(first(g['PlanePositionSequence'])?.['ImagePositionPatient']);
    const segNo = asNum(first(g['SegmentIdentificationSequence'])?.['ReferencedSegmentNumber']);
    if (!ipp || !byNumber.has(segNo)) throw new Error('The AI findings are inconsistent (frame position or segment).');
    origin ??= ipp;
    // One in-plane origin for every frame: a tilted or sheared stack cannot be sampled this way.
    const off = [ipp[0] - origin[0], ipp[1] - origin[1], ipp[2] - origin[2]];
    const inPlane = Math.hypot(dot(off, rowCos), dot(off, colCos));
    if (inPlane > GEOMETRY_TOLERANCE_MM) throw new Error('The AI findings use a tilted slice geometry that is not supported.');
    const dist = dot(ipp, normal);
    const key = dist.toFixed(2);
    let slice = sliceByDist.get(key);
    if (!slice) {
      const deriv = first(g['DerivationImageSequence']);
      const src = first(deriv?.['SourceImageSequence']);
      slice = { dist, labels: new Uint8Array(frameSize), sopUid: String(src?.['ReferencedSOPInstanceUID'] ?? '') };
      sliceByDist.set(key, slice);
    }
    const seg = byNumber.get(segNo) as AiSegment;
    const base = f * frameSize;
    let count = 0;
    for (let i = 0; i < frameSize; i++) {
      const on = type === 'BINARY' ? (px[(base + i) >> 3] >> ((base + i) & 7)) & 1 : px[base + i] >= 128 ? 1 : 0;
      if (on) { slice.labels[i] = segNo; count++; }
    }
    seg.voxels += count;
    if (count > 0 && slice.sopUid && !seg.sopUids.includes(slice.sopUid)) seg.sopUids.push(slice.sopUid);
  }
  if (!origin) throw new Error('The AI findings contain no frames.');
  const voxelMm3 = spacing[0] * spacing[1] * (Number.isFinite(thickness) && thickness > 0 ? thickness : 1);
  for (const s of segments) s.volumeMm3 = s.voxels * voxelMm3;

  return {
    studyUid, seriesUid: String(ds['SeriesInstanceUID'] ?? ''), sopUid: String(ds['SOPInstanceUID'] ?? ''),
    frameOfReferenceUid: String(ds['FrameOfReferenceUID'] ?? ''), rows, columns, origin, rowCos, colCos, normal,
    rowSpacing: spacing[0], columnSpacing: spacing[1], sliceThickness: Number.isFinite(thickness) && thickness > 0 ? thickness : 1,
    slices: [...sliceByDist.values()].sort((a, b) => a.dist - b.dist), segments,
  };
}

function readSegments(seq: unknown): AiSegment[] {
  const out: AiSegment[] = [];
  for (const raw of asArray<Dict>(seq)) {
    const number = asNum(raw['SegmentNumber']);
    if (!Number.isInteger(number) || number < 1 || number > 255 || out.some((s) => s.number === number)) continue;
    if (out.length >= MAX_SEGMENTS) break;
    out.push({
      number, label: cleanText(String(raw['SegmentLabel'] ?? `Segment ${number}`)) || `Segment ${number}`,
      algorithm: cleanText(String(raw['SegmentAlgorithmName'] ?? '')), origin: cleanText(String(raw['SegmentAlgorithmType'] ?? '')),
      voxels: 0, volumeMm3: 0, sopUids: [],
    });
  }
  if (!out.length) throw new Error('The AI findings list no segments.');
  return out;
}

/** The segment number at a patient (world) coordinate, or 0 when the mask has nothing there. */
export function sampleMask(mask: SegMask, x: number, y: number, z: number): number {
  const d = x * mask.normal[0] + y * mask.normal[1] + z * mask.normal[2];
  const slice = sliceAt(mask, d);
  if (!slice) return 0;
  const vx = x - mask.origin[0], vy = y - mask.origin[1], vz = z - mask.origin[2];
  const col = Math.floor((vx * mask.rowCos[0] + vy * mask.rowCos[1] + vz * mask.rowCos[2]) / mask.columnSpacing + 0.5);
  const row = Math.floor((vx * mask.colCos[0] + vy * mask.colCos[1] + vz * mask.colCos[2]) / mask.rowSpacing + 0.5);
  if (col < 0 || row < 0 || col >= mask.columns || row >= mask.rows) return 0;
  return slice.labels[row * mask.columns + col];
}

/** The slice whose centre is within half a slice thickness of `dist`, by binary search. */
export function sliceAt(mask: SegMask, dist: number): Slice | null {
  const s = mask.slices;
  const tol = mask.sliceThickness / 2;
  let lo = 0, hi = s.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid].dist < dist) lo = mid + 1; else hi = mid;
  }
  let best: Slice | null = null;
  for (const i of [lo - 1, lo]) {
    if (i >= 0 && i < s.length && Math.abs(s[i].dist - dist) <= tol && (!best || Math.abs(s[i].dist - dist) < Math.abs(best.dist - dist))) best = s[i];
  }
  return best;
}
