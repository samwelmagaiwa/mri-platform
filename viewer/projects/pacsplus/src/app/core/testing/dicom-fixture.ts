/**
 * Builds small, valid DICOM Part-10 byte streams (explicit VR little endian) for tests: an image file and a
 * DICOMDIR. Nothing here is used by the app itself.
 */

const LONG_VRS = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN']);
const enc = new TextEncoder();

function pad(bytes: Uint8Array, filler: number): Uint8Array {
  if (bytes.length % 2 === 0) return bytes;
  const out = new Uint8Array(bytes.length + 1);
  out.set(bytes);
  out[bytes.length] = filler;
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** One data element with an explicit value (raw bytes). */
export function element(group: number, el: number, vr: string, value: Uint8Array, declaredLength = value.length): Uint8Array {
  const long = LONG_VRS.has(vr);
  const head = new DataView(new ArrayBuffer(long ? 12 : 8));
  head.setUint16(0, group, true);
  head.setUint16(2, el, true);
  head.setUint8(4, vr.charCodeAt(0));
  head.setUint8(5, vr.charCodeAt(1));
  if (long) head.setUint32(8, declaredLength, true);
  else head.setUint16(6, declaredLength, true);
  return concat([new Uint8Array(head.buffer), value]);
}

export const str = (g: number, e: number, vr: string, v: string): Uint8Array => {
  const bytes = pad(enc.encode(v), vr === 'UI' ? 0 : 0x20);
  return element(g, e, vr, bytes);
};

export const us = (g: number, e: number, n: number): Uint8Array => {
  const b = new DataView(new ArrayBuffer(2));
  b.setUint16(0, n, true);
  return element(g, e, 'US', new Uint8Array(b.buffer));
};

export interface ImageFixture {
  sop: string;
  study: string;
  series: string;
  patientId: string;
  patientName: string;
  birthDate: string;
  sex: string;
  studyDate: string;
  studyTime: string;
  studyDescription: string;
  seriesDescription: string;
  accession: string;
  modality: string;
  seriesNumber: string;
  instanceNumber: string;
  rows: number | null;
  columns: number | null;
  /** Raw NumberOfFrames text; null leaves the attribute out. */
  frames: string | null;
  /** False leaves the pixel data element out (a report, a key object). */
  pixels: boolean;
  /** Bytes of private data before the patient attributes, to push the pixel data far from the start. */
  padding: number;
}

export const IMAGE_DEFAULTS: ImageFixture = {
  sop: '1.2.826.0.1.3680043.8.498.1', study: '1.2.826.0.1.3680043.8.498.100', series: '1.2.826.0.1.3680043.8.498.200',
  patientId: 'MRN-1001', patientName: 'DOE^JANE', birthDate: '19800102', sex: 'F',
  studyDate: '20261201', studyTime: '101500', studyDescription: 'CT CHEST', seriesDescription: 'LUNG', accession: 'ACC1',
  modality: 'CT', seriesNumber: '2', instanceNumber: '1', rows: 64, columns: 64, frames: null, pixels: true, padding: 0,
};

/** A DICOM image file. Attribute tags are written in ascending order, as the standard requires. */
export function dicomImage(over: Partial<ImageFixture> = {}): Uint8Array {
  const o = { ...IMAGE_DEFAULTS, ...over };
  const meta = str(0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1');
  const metaLength = element(0x0002, 0x0000, 'UL', new Uint8Array(new Uint32Array([meta.length]).buffer));
  const body: Uint8Array[] = [
    str(0x0008, 0x0018, 'UI', o.sop), str(0x0008, 0x0020, 'DA', o.studyDate), str(0x0008, 0x0030, 'TM', o.studyTime),
    str(0x0008, 0x0050, 'SH', o.accession), str(0x0008, 0x0060, 'CS', o.modality), str(0x0008, 0x1030, 'LO', o.studyDescription),
    str(0x0008, 0x103e, 'LO', o.seriesDescription),
  ];
  if (o.padding > 0) body.push(element(0x0009, 0x1001, 'OB', new Uint8Array(o.padding)));
  body.push(
    str(0x0010, 0x0010, 'PN', o.patientName), str(0x0010, 0x0020, 'LO', o.patientId), str(0x0010, 0x0030, 'DA', o.birthDate),
    str(0x0010, 0x0040, 'CS', o.sex), str(0x0020, 0x000d, 'UI', o.study), str(0x0020, 0x000e, 'UI', o.series),
    str(0x0020, 0x0011, 'IS', o.seriesNumber), str(0x0020, 0x0013, 'IS', o.instanceNumber),
  );
  if (o.frames !== null) body.push(str(0x0028, 0x0008, 'IS', o.frames));
  if (o.rows !== null) body.push(us(0x0028, 0x0010, o.rows));
  if (o.columns !== null) body.push(us(0x0028, 0x0011, o.columns));
  if (o.pixels) body.push(element(0x7fe0, 0x0010, 'OW', new Uint8Array(32)));
  return concat([new Uint8Array(128), enc.encode('DICM'), metaLength, meta, ...body]);
}

export interface DirImage { file: string[]; sop: string; instance: string }
export interface DirSeries { uid: string; number: string; modality: string; images: DirImage[] }
export interface DirStudy { uid: string; date: string; series: DirSeries[] }
export interface DirPatient { id: string; name: string; studies: DirStudy[] }

function item(parts: Uint8Array[]): Uint8Array {
  const content = concat(parts);
  const head = new DataView(new ArrayBuffer(8));
  head.setUint16(0, 0xfffe, true);
  head.setUint16(2, 0xe000, true);
  head.setUint32(4, content.length, true);
  return concat([new Uint8Array(head.buffer), content]);
}

/** A DICOMDIR (Media Storage Directory) listing the given patients, as found at the root of a CD. */
export function dicomDir(patients: DirPatient[]): Uint8Array {
  const records: Uint8Array[] = [];
  for (const p of patients) {
    records.push(item([str(0x0004, 0x1430, 'CS', 'PATIENT'), str(0x0010, 0x0010, 'PN', p.name), str(0x0010, 0x0020, 'LO', p.id)]));
    for (const s of p.studies) {
      records.push(item([str(0x0004, 0x1430, 'CS', 'STUDY'), str(0x0008, 0x0020, 'DA', s.date), str(0x0020, 0x000d, 'UI', s.uid)]));
      for (const se of s.series) {
        records.push(item([str(0x0004, 0x1430, 'CS', 'SERIES'), str(0x0008, 0x0060, 'CS', se.modality), str(0x0020, 0x000e, 'UI', se.uid), str(0x0020, 0x0011, 'IS', se.number)]));
        for (const im of se.images) {
          records.push(item([str(0x0004, 0x1430, 'CS', 'IMAGE'), str(0x0004, 0x1500, 'CS', im.file.join('\\')), str(0x0008, 0x1155, 'UI', im.sop), str(0x0020, 0x0013, 'IS', im.instance)]));
        }
      }
    }
  }
  const meta = str(0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1');
  const metaLength = element(0x0002, 0x0000, 'UL', new Uint8Array(new Uint32Array([meta.length]).buffer));
  return concat([new Uint8Array(128), enc.encode('DICM'), metaLength, meta, element(0x0004, 0x1220, 'SQ', concat(records))]);
}

/** Turns a byte stream into the ArrayBuffer a bridge call returns. */
export function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** An in-memory folder: `read` answers like the desktop's bounded header read (the first `n` bytes, or less). */
export class FakeFolder {
  readonly reads: { rel: string; n: number }[] = [];
  inFlight = 0;
  maxInFlight = 0;
  /** Milliseconds each read takes (0 = resolves at once). */
  delay = 0;
  failing = new Set<string>();

  constructor(readonly files: Map<string, Uint8Array>) {}

  listing(): { relPath: string; size: number }[] {
    return [...this.files].map(([relPath, bytes]) => ({ relPath, size: bytes.length }));
  }

  readonly head = async (rel: string, n: number): Promise<ArrayBuffer> => {
    this.reads.push({ rel, n });
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
      if (this.failing.has(rel)) throw new Error('The file could not be found.');
      const bytes = this.files.get(rel);
      if (!bytes) throw new Error('The file could not be found.');
      return toBuffer(bytes.subarray(0, Math.min(n, bytes.length)));
    } finally {
      this.inFlight--;
    }
  };

  readonly whole = async (rel: string): Promise<ArrayBuffer> => {
    const bytes = this.files.get(rel);
    if (!bytes) throw new Error('The file could not be found.');
    return toBuffer(bytes);
  };
}
