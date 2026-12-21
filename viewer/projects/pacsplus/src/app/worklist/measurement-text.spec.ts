import { metaData } from '@cornerstonejs/core';
import { data as dcm } from '@dcmjs-org/dcmjs';
import { ViewExam } from '../viewer/exam.model';
import { buildAnnotationDocument, buildKeyImageDocument } from '../viewer/reading-docs';
import { measurementsText, readMeasurements } from './measurement-text';

// Fixture copied from reading-docs.spec.ts: a two-image CT exam and Length annotations on it.
const STUDY = '1.2.826.0.1.3680043.8.498.100';
const SERIES = '1.2.826.0.1.3680043.8.498.101';
const FOR = '1.2.826.0.1.3680043.8.498.102';
const DOC_SERIES = '1.2.826.0.1.3680043.8.498.200';
const CT = '1.2.840.10008.5.1.4.1.1.2';

const sop = (n: number) => `1.2.826.0.1.3680043.8.498.100${n}`;
const imageId = (n: number) => `wadors:http://localhost/api/v1/dicomweb/studies/${STUDY}/series/${SERIES}/instances/${sop(n)}/frames/1`;

const json = (n: number) => ({
  '00080016': { vr: 'UI', Value: [CT] }, '00080018': { vr: 'UI', Value: [sop(n)] }, '00080060': { vr: 'CS', Value: ['CT'] },
  '00080020': { vr: 'DA', Value: ['20261201'] }, '00080030': { vr: 'TM', Value: ['101500'] },
  '00100010': { vr: 'PN', Value: [{ Alphabetic: 'DOE^JANE' }] }, '00100020': { vr: 'LO', Value: ['P1'] },
  '00100030': { vr: 'DA', Value: ['19800101'] }, '00100040': { vr: 'CS', Value: ['F'] },
  '0020000D': { vr: 'UI', Value: [STUDY] }, '0020000E': { vr: 'UI', Value: [SERIES] }, '00200010': { vr: 'SH', Value: ['1'] },
  '00200011': { vr: 'IS', Value: [1] }, '00200013': { vr: 'IS', Value: [n] }, '00200052': { vr: 'UI', Value: [FOR] },
  '00200032': { vr: 'DS', Value: [0, 0, n] }, '00200037': { vr: 'DS', Value: [1, 0, 0, 0, 1, 0] },
  '00280010': { vr: 'US', Value: [64] }, '00280011': { vr: 'US', Value: [64] }, '00280030': { vr: 'DS', Value: [0.5, 0.5] },
  '00280002': { vr: 'US', Value: [1] }, '00280004': { vr: 'CS', Value: ['MONOCHROME2'] },
  '00280100': { vr: 'US', Value: [16] }, '00280101': { vr: 'US', Value: [16] }, '00280102': { vr: 'US', Value: [15] }, '00280103': { vr: 'US', Value: [1] },
});

/** Stands in for the image loader's metadata provider: what the adapters ask Cornerstone about an image. */
function registerFixtureMetadata(): void {
  const byId = new Map([1, 2].map((n) => [imageId(n), n]));
  metaData.addProvider((type: string, id: string) => {
    const n = byId.get(id);
    if (n === undefined) return undefined;
    switch (type) {
      case 'sopCommonModule': return { sopInstanceUID: sop(n), sopClassUID: CT };
      case 'instance': return { SOPInstanceUID: sop(n), SOPClassUID: CT, SeriesInstanceUID: SERIES, StudyInstanceUID: STUDY, Modality: 'CT',
        PatientName: 'DOE^JANE', PatientID: 'P1', PatientBirthDate: '19800101', PatientSex: 'F', StudyDate: '20261201', StudyTime: '101500',
        SeriesNumber: 1, InstanceNumber: n, FrameOfReferenceUID: FOR, Rows: 64, Columns: 64, PixelSpacing: [0.5, 0.5] };
      case 'frameNumber': return 1;
      case 'imagePlaneModule': return {
        frameOfReferenceUID: FOR, rows: 64, columns: 64, imageOrientationPatient: [1, 0, 0, 0, 1, 0], rowCosines: [1, 0, 0], columnCosines: [0, 1, 0],
        imagePositionPatient: [0, 0, n], pixelSpacing: [0.5, 0.5], rowPixelSpacing: 0.5, columnPixelSpacing: 0.5, sliceThickness: 1, usingDefaultValues: false,
      };
      default: return undefined;
    }
  }, 10000);
}

async function makeExam(): Promise<ViewExam> {
  const images = [1, 2].map((n) => ({
    imageId: imageId(n), sopUid: sop(n), instanceNumber: n, position: [0, 0, n], sliceLocation: n, sliceThickness: 1, frames: 1, meta: json(n),
  }));
  registerFixtureMetadata();
  return {
    key: 's1', studyId: '1', studyUid: STUDY, patientId: 'P1', patientName: 'DOE JANE', sex: 'F', birthDate: '19800101', studyDate: '20261201',
    studyTime: '101500', description: '', accession: '', institution: '', modality: 'CT', local: false,
    series: [{
      key: `s1/${SERIES}`, examKey: 's1', seriesUid: SERIES, number: 1, modality: 'CT', description: 'Chest', images,
      frameOfReferenceUid: FOR, orientation: [1, 0, 0, 0, 1, 0], rows: 64, columns: 64, pixelSpacing: [0.5, 0.5],
    }],
  } as ViewExam;
}

const length = (n: number, extra: Record<string, unknown> = {}) => ({
  annotationUID: `a${n}`, highlighted: false, invalidated: false, isLocked: false, isVisible: true,
  metadata: { toolName: 'Length', referencedImageId: imageId(n), FrameOfReferenceUID: FOR, ...extra },
  data: {
    handles: { points: [[2, 3, n], [12, 3, n]], activeHandleIndex: 0, textBox: { hasMoved: false } },
    cachedStats: { [`imageId:${imageId(n)}`]: { length: 5, unit: 'mm' } },
  },
});


describe('measurement text', () => {
  let exam: ViewExam;
  beforeAll(async () => { exam = await makeExam(); });

  it('reads the numbers the viewer stored in its SR', () => {
    const built = buildAnnotationDocument(exam, [length(1), length(2)] as never, 'dr.who', DOC_SERIES);
    const lines = readMeasurements(built.bytes, STUDY);
    expect(lines).toEqual([{ name: 'Length', value: 5, unit: 'mm' }, { name: 'Length', value: 5, unit: 'mm' }]);
    expect(measurementsText(lines)).toBe('MEASUREMENTS (from the viewer):\n- Length: 5 mm\n- Length: 5 mm');
  });

  it('gives an empty text for an exam without measurements', () => {
    const built = buildAnnotationDocument(exam, [], 'dr.who', DOC_SERIES);
    expect(readMeasurements(built.bytes, STUDY)).toEqual([]);
    expect(measurementsText([])).toBe('');
  });

  it('refuses documents of another exam, class or size (the writer check is shared with reading-docs)', () => {
    const built = buildAnnotationDocument(exam, [length(1)] as never, 'u', DOC_SERIES);
    expect(() => readMeasurements(built.bytes, '1.2.3')).toThrowError(/different exam/);
    expect(() => readMeasurements(new Uint8Array(0), STUDY)).toThrowError(/missing or too large/);
    const ko = buildKeyImageDocument(exam, [sop(1)], 'u', DOC_SERIES);
    expect(() => readMeasurements(ko.bytes, STUDY)).toThrowError(/not a Structured Report/);
  });
});
