/**
 * DICOMweb multipart/related helpers (PS3.18): build a STOW-RS request body and split a WADO-RS
 * instance response. Pure functions on bytes, with hard limits, because the response is data from
 * the network and must never be trusted to be well formed.
 */

const CRLF = [0x0d, 0x0a];
const MAX_PARTS = 64;
/** RFC 2046: a boundary is 1–70 characters from a restricted set. */
const BOUNDARY_RE = /^[0-9A-Za-z'()+_,\-./:=?]{1,70}$/;

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0x7f);

export interface StowRequest {
  body: Uint8Array;
  /** Value for the request's Content-Type header. */
  contentType: string;
}

/** A fresh, unguessable boundary (never appears inside the payload in practice; checked below anyway). */
export function randomBoundary(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return `mnhpacs-${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

function indexOf(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** Wraps DICOM Part 10 files in a multipart/related STOW-RS body. */
export function buildStowRequest(files: Uint8Array[], boundary = randomBoundary()): StowRequest {
  if (!files.length || files.length > MAX_PARTS) throw new Error('A STOW request carries 1–64 instances.');
  if (!BOUNDARY_RE.test(boundary)) throw new Error('Invalid multipart boundary.');
  const marker = ascii(boundary);
  for (const f of files) if (indexOf(f, marker) >= 0) throw new Error('Multipart boundary collides with the payload.');
  const head = ascii(`--${boundary}\r\nContent-Type: application/dicom\r\n\r\n`);
  const tail = ascii(`\r\n--${boundary}--\r\n`);
  const sep = ascii('\r\n');
  const total = files.reduce((n, f) => n + head.length + f.length + sep.length, 0) + tail.length;
  const body = new Uint8Array(total);
  let o = 0;
  files.forEach((f, i) => {
    body.set(head, o); o += head.length;
    body.set(f, o); o += f.length;
    if (i < files.length - 1) { body.set(sep, o); o += sep.length; }
  });
  body.set(tail, o);
  return { body, contentType: `multipart/related; type="application/dicom"; boundary=${boundary}` };
}

/** Extracts the boundary parameter of a multipart Content-Type, or null when it is missing or malformed. */
export function boundaryOf(contentType: string | null): string | null {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType ?? '');
  const b = m?.[1] ?? m?.[2] ?? '';
  return BOUNDARY_RE.test(b) ? b : null;
}

/**
 * Splits a multipart/related body into its parts (the bytes after each part's header block).
 * Throws on a malformed body; never reads past the buffer.
 */
export function parseMultipart(data: Uint8Array, contentType: string | null, maxPartBytes = 16 * 1024 * 1024): Uint8Array[] {
  const boundary = boundaryOf(contentType);
  if (!boundary) throw new Error('The server answered without a valid multipart boundary.');
  const delim = ascii(`--${boundary}`);
  const parts: Uint8Array[] = [];
  let pos = indexOf(data, delim);
  while (pos >= 0) {
    let start = pos + delim.length;
    if (data[start] === 0x2d && data[start + 1] === 0x2d) break; // closing delimiter
    if (data[start] === CRLF[0] && data[start + 1] === CRLF[1]) start += 2; else throw new Error('Malformed multipart body.');
    const next = indexOf(data, delim, start);
    if (next < 0) throw new Error('Unterminated multipart body.');
    // The part's header block ends at the first blank line; the body is followed by CRLF before the next delimiter.
    const headerEnd = indexOf(data.subarray(start, next), ascii('\r\n\r\n'));
    const bodyStart = headerEnd >= 0 ? start + headerEnd + 4 : start;
    const end = Math.max(bodyStart, next - 2);
    if (end - bodyStart > maxPartBytes) throw new Error('A multipart part is too large.');
    parts.push(data.subarray(bodyStart, end));
    if (parts.length > MAX_PARTS) throw new Error('Too many multipart parts.');
    pos = next;
  }
  return parts;
}

/** Outcome of a STOW-RS response (PS3.18 §10.5): ok only when the server reports no failed instance. */
export function stowSucceeded(response: unknown): boolean {
  if (!response || typeof response !== 'object') return false;
  const r = response as Record<string, { Value?: unknown[] } | undefined>;
  const failed = r['00081198']?.Value ?? [];
  const referenced = r['00081199']?.Value ?? [];
  return failed.length === 0 && referenced.length > 0;
}
