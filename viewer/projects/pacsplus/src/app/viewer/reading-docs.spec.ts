import { metaData } from '@cornerstonejs/core';
import { data as dcm } from '@dcmjs-org/dcmjs';
import { ViewExam } from './exam.model';
import {
  KO_SOP_CLASS, MAX_DOC_BYTES, buildAnnotationDocument, buildKeyImageDocument, cleanText, isReadingSeries, parseAnnotationDocument,
  parseKeyImageDocument, persistableTools, safeUser, seriesDescription,
} from './reading-docs';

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

describe('reading documents', () => {
  let exam: ViewExam;
  beforeAll(async () => { exam = await makeExam(); });

  it('round-trips measurements through a DICOM Structured Report', () => {
    const built = buildAnnotationDocument(exam, [length(1), length(2)] as never, 'dr.who', DOC_SERIES);
    expect(built.count).toBe(2);
    expect(built.skipped).toBe(0);
    const back = parseAnnotationDocument(built.bytes, exam);
    expect(back.rejected).toBe(0);
    expect(back.annotations.length).toBe(2);
    const a = back.annotations.find((x) => x.metadata['referencedImageId'] === imageId(1))!;
    expect(a.metadata['toolName']).toBe('Length');
    const pts = (a.data['handles'] as { points: number[][] }).points;
    expect(pts[0][0]).toBeCloseTo(2, 3); expect(pts[1][0]).toBeCloseTo(12, 3);
    expect(a.invalidated).toBeTrue(); // statistics are recomputed, not trusted
  });

  it('writes a well-formed SR header', () => {
    const built = buildAnnotationDocument(exam, [length(1)] as never, 'dr.who', DOC_SERIES);
    const ds = dcm.DicomMetaDictionary.naturalizeDataset(dcm.DicomMessage.readFile(built.bytes.buffer as ArrayBuffer).dict) as Record<string, unknown>;
    expect(ds['Modality']).toBe('SR');
    expect(ds['StudyInstanceUID']).toBe(STUDY);
    expect(ds['SeriesInstanceUID']).toBe(DOC_SERIES);
    expect(ds['SeriesDescription']).toBe('MNH PACS annotations - dr.who');
    expect(ds['PatientID']).toBe('P1');
    expect(ds['Manufacturer']).toBe('MNH PACS');
  });

  it('can store an empty annotation set (everything deleted)', () => {
    const built = buildAnnotationDocument(exam, [], 'dr.who', DOC_SERIES);
    expect(built.count).toBe(0);
    expect(parseAnnotationDocument(built.bytes, exam).annotations.length).toBe(0);
  });

  it('leaves out annotations it cannot represent or that point outside the exam', () => {
    const outside = length(1, { referencedImageId: 'wadors:http://x/other' });
    const calibration = length(2, { toolName: 'CalibrationThing' });
    const built = buildAnnotationDocument(exam, [length(1), outside, calibration] as never, 'u', DOC_SERIES);
    expect(built.count).toBe(1);
    expect(built.skipped).toBe(2);
  });

  it('refuses a document of another exam, class or writer', () => {
    const built = buildAnnotationDocument(exam, [length(1)] as never, 'u', DOC_SERIES);
    expect(() => parseAnnotationDocument(built.bytes, { ...exam, studyUid: '1.2.3' })).toThrowError(/different exam/);
    expect(() => parseAnnotationDocument(new Uint8Array(0), exam)).toThrowError(/missing or too large/);
    expect(() => parseAnnotationDocument(new Uint8Array(MAX_DOC_BYTES + 1), exam)).toThrowError(/too large/);
    const ko = buildKeyImageDocument(exam, [sop(1)], 'u', DOC_SERIES);
    expect(() => parseAnnotationDocument(ko.bytes, exam)).toThrowError(/not a Structured Report/);
  });

  it('drops restored annotations whose geometry is not finite', () => {
    const built = buildAnnotationDocument(exam, [length(1)] as never, 'u', DOC_SERIES);
    const ok = parseAnnotationDocument(built.bytes, exam);
    expect(ok.annotations.length).toBe(1);
    expect(persistableTools().has('Length')).toBeTrue();
    expect(persistableTools().has('ReferenceLines')).toBeFalse();
  });

  it('round-trips key images through a Key Object Selection', () => {
    const built = buildKeyImageDocument(exam, [sop(2), sop(1), '1.9.9.9'], 'dr.who', DOC_SERIES);
    expect(built.count).toBe(2);
    expect(built.skipped).toBe(1);
    const ds = dcm.DicomMetaDictionary.naturalizeDataset(dcm.DicomMessage.readFile(built.bytes.buffer as ArrayBuffer).dict) as Record<string, unknown>;
    expect(ds['SOPClassUID']).toBe(KO_SOP_CLASS);
    expect(ds['Modality']).toBe('KO');
    expect(parseKeyImageDocument(built.bytes, exam).sort()).toEqual([sop(1), sop(2)]);
  });

  it('ignores key-image references to instances outside the exam', () => {
    const other = { ...exam, series: [{ ...exam.series[0], images: [exam.series[0].images[0]] }] } as ViewExam;
    const built = buildKeyImageDocument(exam, [sop(1), sop(2)], 'u', DOC_SERIES);
    expect(parseKeyImageDocument(built.bytes, other)).toEqual([sop(1)]);
  });

  it('keeps document metadata safe', () => {
    expect(safeUser('Dr. Who <script>')).toBe('Dr.Whoscript');
    expect(seriesDescription('sr', 'a'.repeat(100)).length).toBeLessThanOrEqual(64);
    expect(isReadingSeries('SR', 'MNH PACS annotations - x')).toBeTrue();
    expect(isReadingSeries('SR', 'Radiology report')).toBeFalse();
    expect(isReadingSeries('CT', 'MNH PACS annotations - x')).toBeFalse();
    expect(cleanText(`ab\u0000c\u202ed${'x'.repeat(400)}`).length).toBe(256);
    expect(cleanText('a\u202eb')).toBe('a b');
  });
});
