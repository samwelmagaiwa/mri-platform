import { data as dcm } from '@dcmjs-org/dcmjs';
import { SEG_SOP_CLASS, parseSeg, sampleMask } from './seg-parse';

const STUDY = '1.2.3.4';
const ROWS = 8;
const COLS = 8;

interface Frame { z: number; segment: number; pixels: [number, number][]; ipp?: number[] }

/** A BINARY SEG: 8×8 frames, 1 mm pixels, 2 mm slices stacked along +z, written like the platform's AI service does. */
function buildSeg(frames: Frame[], over: Record<string, unknown> = {}): Uint8Array {
  const bits = new Uint8Array(Math.ceil((frames.length * ROWS * COLS) / 8));
  frames.forEach((fr, f) => {
    for (const [r, c] of fr.pixels) { const i = f * ROWS * COLS + r * COLS + c; bits[i >> 3] |= 1 << (i & 7); }
  });
  const ds: Record<string, unknown> = {
    SOPClassUID: SEG_SOP_CLASS, SOPInstanceUID: '1.2.3.4.9', StudyInstanceUID: STUDY, SeriesInstanceUID: '1.2.3.4.8', Modality: 'SEG',
    FrameOfReferenceUID: '1.2.3.4.7', Rows: ROWS, Columns: COLS, NumberOfFrames: frames.length, BitsAllocated: 1, BitsStored: 1, HighBit: 0,
    SamplesPerPixel: 1, PhotometricInterpretation: 'MONOCHROME2', PixelRepresentation: 0, SegmentationType: 'BINARY',
    SegmentSequence: [
      { SegmentNumber: 1, SegmentLabel: 'Nodule 1 (7.4 mm)', SegmentAlgorithmType: 'AUTOMATIC', SegmentAlgorithmName: 'lung_nodule_ct_detection' },
      { SegmentNumber: 2, SegmentLabel: 'Nodule\u202e 2', SegmentAlgorithmType: 'AUTOMATIC', SegmentAlgorithmName: 'lung_nodule_ct_detection' },
    ],
    SharedFunctionalGroupsSequence: [{
      PlaneOrientationSequence: [{ ImageOrientationPatient: [1, 0, 0, 0, 1, 0] }],
      PixelMeasuresSequence: [{ PixelSpacing: [1, 1], SliceThickness: 2 }],
    }],
    PerFrameFunctionalGroupsSequence: frames.map((fr, i) => ({
      PlanePositionSequence: [{ ImagePositionPatient: fr.ipp ?? [10, 20, fr.z] }],
      SegmentIdentificationSequence: [{ ReferencedSegmentNumber: fr.segment }],
      DerivationImageSequence: [{ SourceImageSequence: [{ ReferencedSOPInstanceUID: `9.9.${i}` }] }],
    })),
    PixelData: [bits.buffer],
    _meta: { TransferSyntaxUID: { Value: ['1.2.840.10008.1.2.1'], vr: 'UI' } },
    ...over,
  };
  return new Uint8Array(dcm.datasetToDict(ds as never).write());
}

describe('parseSeg / sampleMask', () => {

  const frames: Frame[] = [
    { z: 0, segment: 1, pixels: [[2, 3], [2, 4]] },
    { z: 2, segment: 1, pixels: [[2, 3]] },
    { z: 2, segment: 2, pixels: [[6, 6]] },
  ];

  it('reads segments, frames and per-segment statistics', () => {
    const m = parseSeg(buildSeg(frames), STUDY);
    expect(m.rows).toBe(ROWS);
    expect(m.slices.length).toBe(2); // two segments in the z=2 frame share one slice
    expect(m.segments.map((s) => [s.number, s.voxels])).toEqual([[1, 3], [2, 1]]);
    expect(m.segments[0].volumeMm3).toBe(3 * 1 * 1 * 2);
    expect(m.segments[0].sopUids).toEqual(['9.9.0', '9.9.1']);
    expect(m.segments[0].label).toBe('Nodule 1 (7.4 mm)');
    expect(m.segments[1].label).not.toContain('\u202e'); // bidi control characters are stripped
  });

  it('samples by patient coordinates: in-plane, between slices and outside', () => {
    const m = parseSeg(buildSeg(frames), STUDY);
    // pixel (row 2, col 3) of the slice at z=0 sits at x = 10 + 3, y = 20 + 2
    expect(sampleMask(m, 13, 22, 0)).toBe(1);
    expect(sampleMask(m, 13, 22, 0.9)).toBe(1); // within half a slice thickness
    expect(sampleMask(m, 13, 22, 1.1)).toBe(1); // ...of the z=2 slice, which also marks (2,3)
    expect(sampleMask(m, 16, 26, 2)).toBe(2);
    expect(sampleMask(m, 13, 22, 4)).toBe(0); // beyond the last slice
    expect(sampleMask(m, 14, 23, 0)).toBe(0); // an empty pixel
    expect(sampleMask(m, 9.4, 22, 0)).toBe(0); // left of the image
    expect(sampleMask(m, 13, 28.6, 0)).toBe(0); // below the image
    expect(sampleMask(m, Number.NaN, 22, 0)).toBe(0);
  });

  it('refuses another exam, other SOP classes and unsupported kinds', () => {
    expect(() => parseSeg(buildSeg(frames), '9.9.9')).toThrowError(/different exam/);
    expect(() => parseSeg(buildSeg(frames, { SOPClassUID: '1.2.840.10008.5.1.4.1.1.2', Modality: 'CT' }), STUDY)).toThrowError(/not a DICOM segmentation/);
    expect(() => parseSeg(buildSeg(frames, { SegmentationType: 'LABELMAP' }), STUDY)).toThrowError(/not supported/);
    expect(() => parseSeg(new Uint8Array(0), STUDY)).toThrowError(/missing or too large/);
  });

  it('refuses inconsistent or hostile geometry', () => {
    expect(() => parseSeg(buildSeg(frames, { Rows: 100000 }), STUDY)).toThrowError(/invalid size/);
    expect(() => parseSeg(buildSeg(frames, { NumberOfFrames: 2 }), STUDY)).toThrowError(/inconsistent/);
    const tilted = [{ ...frames[0] }, { ...frames[1], ipp: [10, 25, 2] }];
    expect(() => parseSeg(buildSeg(tilted), STUDY)).toThrowError(/tilted/);
    const noSeg: Frame[] = [{ z: 0, segment: 7, pixels: [[0, 0]] }];
    expect(() => parseSeg(buildSeg(noSeg), STUDY)).toThrowError(/inconsistent/);
  });

  it('refuses pixel data that is shorter than the frames need', () => {
    expect(() => parseSeg(buildSeg(frames, { PixelData: [new Uint8Array(2).buffer] }), STUDY)).toThrowError(/no usable pixel data/);
  });
});
