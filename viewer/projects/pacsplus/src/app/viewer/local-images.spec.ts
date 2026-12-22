import { CdImage } from '../core/dicomdir';
import { localSeriesImages } from './local-images';

const img = (relPath: string, instanceNumber: number, frames?: number): CdImage => ({ relPath, sopUid: `1.${instanceNumber}`, instanceNumber, ...(frames ? { frames } : {}) });

describe('localSeriesImages', () => {
  it('orders single-frame files by instance number and keeps their numbers', () => {
    const out = localSeriesImages('h', [img('b', 2), img('a', 1), img('c', 3)]);
    expect(out.map((i) => i.instanceNumber)).toEqual([1, 2, 3]);
    expect(out[0].imageId).toBe('wadouri:app://pacsplus/local/h/a');
    expect(out.every((i) => i.frames === 1 && !i.imageId.includes('frame='))).toBeTrue();
  });

  it('gives a multi-frame file one image per frame, counted from frame 1', () => {
    const out = localSeriesImages('h', [img('cine.dcm', 1, 3)]);
    expect(out.map((i) => i.imageId)).toEqual([
      'wadouri:app://pacsplus/local/h/cine.dcm?frame=1', 'wadouri:app://pacsplus/local/h/cine.dcm?frame=2', 'wadouri:app://pacsplus/local/h/cine.dcm?frame=3',
    ]);
    expect(out.map((i) => i.instanceNumber)).toEqual([1001, 1002, 1003]);
    expect(out.every((i) => i.frames === 3)).toBeTrue();
  });

  it('keeps the frames of each file together and in order across files', () => {
    const out = localSeriesImages('h', [img('b', 2, 2), img('a', 1, 2)]);
    expect(out.map((i) => i.imageId.split('/').pop())).toEqual(['a?frame=1', 'a?frame=2', 'b?frame=1', 'b?frame=2']);
    expect(out.map((i) => i.instanceNumber)).toEqual([1001, 1002, 2001, 2002]);
  });

  it('uses the multi-frame numbering for the whole series when only some files have frames', () => {
    const out = localSeriesImages('h', [img('a', 1), img('b', 2, 2)]);
    expect(out.map((i) => i.instanceNumber)).toEqual([1001, 2001, 2002]);
  });

  it('encodes the handle and every path segment so nothing can alter the URL', () => {
    const out = localSeriesImages('h/../x', [img('a b/c#d?e/f%g.dcm', 1)]);
    expect(out[0].imageId).toBe('wadouri:app://pacsplus/local/h%2F..%2Fx/a%20b/c%23d%3Fe/f%25g.dcm');
    expect(out[0].imageId.split('?').length).toBe(1);
  });

  it('does not change the list it is given', () => {
    const list = [img('b', 2), img('a', 1)];
    localSeriesImages('h', list);
    expect(list.map((i) => i.relPath)).toEqual(['b', 'a']);
  });

  it('is empty for no images', () => {
    expect(localSeriesImages('h', [])).toEqual([]);
  });
});
