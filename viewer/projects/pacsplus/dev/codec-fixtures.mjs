/**
 * Compresses synthetic frames with the same Cornerstone codecs the viewer decodes with, so the mock
 * can serve JPEG 2000 / JPEG-LS / JPEG / RLE images and the decode path can be exercised without
 * patient data. Development only.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const cs = (pkg, file) => require(`../../../node_modules/@cornerstonejs/${pkg}/dist/${file}`);

export const TS = {
  explicit: '1.2.840.10008.1.2.1',
  rle: '1.2.840.10008.1.2.5',
  jpegBaseline: '1.2.840.10008.1.2.4.50',
  jpegLsLossless: '1.2.840.10008.1.2.4.80',
  j2kLossless: '1.2.840.10008.1.2.4.90',
};

let libs = null;
async function load() {
  libs ??= {
    j2k: await cs('codec-openjpeg', 'openjpegwasm.js')(),
    jls: await cs('codec-charls', 'charlswasm.js')(),
    jpg: await cs('codec-libjpeg-turbo-8bit', 'libjpegturbowasm.js')(),
  };
  return libs;
}

const bytesOf = (typed) => new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);

/** One frame (Uint16Array, 16-bit unsigned, rows × cols) → the bytes of a single compressed fragment. */
export async function encodeFrame(syntax, px, rows, cols, bits = 16) {
  const { j2k, jls, jpg } = await load();
  const info = { width: cols, height: rows, bitsPerSample: bits, componentCount: 1, isSigned: false };
  if (syntax === TS.j2kLossless) {
    const e = new j2k.J2KEncoder();
    e.getDecodedBuffer(info).set(bytesOf(px));
    e.setQuality(true, 0);
    e.encode();
    const out = Uint8Array.from(e.getEncodedBuffer());
    e.delete();
    return out;
  }
  if (syntax === TS.jpegLsLossless) {
    const e = new jls.JpegLSEncoder();
    e.getDecodedBuffer(info).set(bytesOf(px));
    e.setNearLossless(0);
    e.encode();
    const out = Uint8Array.from(e.getEncodedBuffer());
    e.delete();
    return out;
  }
  if (syntax === TS.jpegBaseline) {
    const e = new jpg.JPEGEncoder();
    e.getDecodedBuffer({ ...info, bitsPerSample: 8 }).set(Uint8Array.from(px, (v) => v >> 4)); // 12-bit → 8-bit
    e.setQuality(95);
    e.encode();
    const out = Uint8Array.from(e.getEncodedBuffer());
    e.delete();
    return out;
  }
  if (syntax === TS.rle) return rleEncode16(px, rows, cols);
  throw new Error(`no encoder for ${syntax}`);
}

/** DICOM RLE (PS3.5 Annex G) of one 16-bit frame: a header of 64-byte offsets, then one PackBits segment per byte plane. */
function rleEncode16(px, rows, cols) {
  const hi = new Uint8Array(rows * cols); const lo = new Uint8Array(rows * cols);
  px.forEach((v, i) => { hi[i] = v >> 8; lo[i] = v & 255; });
  const seg = (plane) => {
    const out = [];
    for (let r = 0; r < rows; r++) {
      const row = plane.subarray(r * cols, (r + 1) * cols);
      let i = 0;
      while (i < row.length) {
        let run = 1;
        while (i + run < row.length && row[i + run] === row[i] && run < 128) run++;
        if (run > 1) { out.push(257 - run, row[i]); i += run; continue; }
        let lit = 1;
        while (i + lit < row.length && lit < 128 && !(row[i + lit] === row[i + lit + 1] && row[i + lit] === row[i + lit + 2] && i + lit + 2 < row.length)) lit++;
        out.push(lit - 1, ...row.subarray(i, i + lit));
        i += lit;
      }
    }
    if (out.length % 2) out.push(0);
    return Uint8Array.from(out);
  };
  const segs = [seg(hi), seg(lo)];
  const header = new DataView(new ArrayBuffer(64));
  header.setUint32(0, segs.length, true);
  let off = 64;
  segs.forEach((s, i) => { header.setUint32(4 + i * 4, off, true); off += s.length; });
  return Uint8Array.from([...new Uint8Array(header.buffer), ...segs[0], ...segs[1]]);
}
