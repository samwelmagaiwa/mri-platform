import { boundaryOf, buildStowRequest, parseMultipart, stowSucceeded } from './stow';

const bytes = (...n: number[]) => Uint8Array.from(n);
const text = (u: Uint8Array) => Array.from(u, (c) => String.fromCharCode(c)).join('');

describe('STOW-RS multipart helpers', () => {
  it('builds a multipart/related body that parses back to the same bytes', () => {
    const a = bytes(1, 2, 3, 0, 255, 13, 10, 7);
    const b = bytes(9, 9);
    const req = buildStowRequest([a, b], 'testboundary');
    expect(req.contentType).toBe('multipart/related; type="application/dicom"; boundary=testboundary');
    const parts = parseMultipart(req.body, req.contentType);
    expect(parts.length).toBe(2);
    expect(Array.from(parts[0])).toEqual(Array.from(a));
    expect(Array.from(parts[1])).toEqual(Array.from(b));
    expect(text(req.body)).toContain('Content-Type: application/dicom');
  });

  it('uses an unguessable boundary by default and rejects bad input', () => {
    const one = buildStowRequest([bytes(1)]);
    const two = buildStowRequest([bytes(1)]);
    expect(one.contentType).not.toBe(two.contentType);
    expect(() => buildStowRequest([])).toThrowError();
    expect(() => buildStowRequest([bytes(1)], 'bad boundary\r\n')).toThrowError(/boundary/);
    expect(() => buildStowRequest([new TextEncoder().encode('xx--bnd--xx')], 'bnd')).toThrowError(/collides/);
  });

  it('reads the boundary of a Content-Type, quoted or not, and refuses malformed ones', () => {
    expect(boundaryOf('multipart/related; boundary=abc123')).toBe('abc123');
    expect(boundaryOf('multipart/related; type="application/dicom"; boundary="a-b_c"')).toBe('a-b_c');
    expect(boundaryOf('multipart/related')).toBeNull();
    expect(boundaryOf(null)).toBeNull();
    expect(boundaryOf(`multipart/related; boundary=${'x'.repeat(71)}`)).toBeNull();
    expect(boundaryOf('multipart/related; boundary="bad<script>"')).toBeNull();
  });

  it('rejects malformed or oversized responses instead of reading past them', () => {
    const ct = 'multipart/related; boundary=B';
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(() => parseMultipart(enc('--B\r\nContent-Type: x\r\n\r\ndata'), ct)).toThrowError(/Unterminated/);
    expect(() => parseMultipart(enc('--Bxx'), ct)).toThrowError(/Malformed/);
    expect(() => parseMultipart(enc('nothing'), 'text/plain')).toThrowError(/boundary/);
    expect(parseMultipart(enc('--B--\r\n'), ct)).toEqual([]);
    const big = enc(`--B\r\nContent-Type: x\r\n\r\n${'a'.repeat(100)}\r\n--B--\r\n`);
    expect(() => parseMultipart(big, ct, 50)).toThrowError(/too large/);
  });

  it('caps the number of parts', () => {
    const ct = 'multipart/related; boundary=B';
    const body = new TextEncoder().encode(`${'--B\r\nContent-Type: x\r\n\r\na\r\n'.repeat(70)}--B--\r\n`);
    expect(() => parseMultipart(body, ct)).toThrowError(/Too many/);
  });

  it('treats only a response with stored and no failed instances as success', () => {
    const ok = { '00081199': { vr: 'SQ', Value: [{}] } };
    expect(stowSucceeded(ok)).toBeTrue();
    expect(stowSucceeded({ ...ok, '00081198': { vr: 'SQ', Value: [{}] } })).toBeFalse();
    expect(stowSucceeded({ '00081199': { vr: 'SQ', Value: [] } })).toBeFalse();
    expect(stowSucceeded({})).toBeFalse();
    expect(stowSucceeded(null)).toBeFalse();
    expect(stowSucceeded('ok')).toBeFalse();
  });
});
