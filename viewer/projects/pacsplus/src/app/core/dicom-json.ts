/** Helpers for DICOM JSON (PS3.18 F.2), the format DICOMweb QIDO-RS / metadata return. */

export interface DicomJsonElement {
  vr: string;
  Value?: unknown[];
  BulkDataURI?: string;
}
export type DicomJson = Record<string, DicomJsonElement | undefined>;

export const Tag = {
  StudyDate: '00080020', StudyTime: '00080030', AccessionNumber: '00080050', Modality: '00080060',
  Manufacturer: '00080070', InstitutionName: '00080080', StudyDescription: '00081030', SeriesDescription: '0008103E',
  PatientName: '00100010', PatientId: '00100020', PatientBirthDate: '00100030', PatientSex: '00100040',
  BodyPartExamined: '00180015', SliceThickness: '00180050',
  StudyInstanceUid: '0020000D', SeriesInstanceUid: '0020000E', StudyId: '00200010',
  SeriesNumber: '00200011', InstanceNumber: '00200013', ImagePositionPatient: '00200032',
  ImageOrientationPatient: '00200037', FrameOfReferenceUid: '00200052', SliceLocation: '00201041',
  NumberOfStudyRelatedSeries: '00201206', NumberOfStudyRelatedInstances: '00201208', NumberOfSeriesRelatedInstances: '00201209',
  Rows: '00280010', Columns: '00280011', PixelSpacing: '00280030', WindowCenter: '00281050', WindowWidth: '00281051',
  SopInstanceUid: '00080018', NumberOfFrames: '00280008', ImageLaterality: '00200062',
  Laterality: '00200060', ViewPosition: '00185101', ProtocolName: '00181030', SeriesTime: '00080031',
} as const;

const MAX_SEQUENCE_DEPTH = 8;

/**
 * Orthanc returns decimal (DS) and integer (IS) strings as JSON *strings* ("-1024"); the DICOM JSON standard
 * allows numbers and most servers send them. Cornerstone reads these values as they come, and `"1" * px + "-1024"`
 * is string concatenation, so rescale, window and geometry would be wrong. Returns a copy with every DS/IS value
 * that is a finite number converted to a number; anything else (empty, malformed) is left untouched.
 */
export function withNumericValues(json: DicomJson, depth = 0): DicomJson {
  const out: DicomJson = {};
  for (const [tag, el] of Object.entries(json)) {
    if (!el || !Array.isArray(el.Value)) { out[tag] = el; continue; }
    if (el.vr === 'DS' || el.vr === 'IS') {
      out[tag] = { ...el, Value: el.Value.map((v) => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v)) };
    } else if (el.vr === 'SQ' && depth < MAX_SEQUENCE_DEPTH) {
      out[tag] = { ...el, Value: el.Value.map((item) => (item && typeof item === 'object' ? withNumericValues(item as DicomJson, depth + 1) : item)) };
    } else {
      out[tag] = el;
    }
  }
  return out;
}

export function first(json: DicomJson | undefined, tag: string): unknown {
  return json?.[tag]?.Value?.[0];
}

export function str(json: DicomJson | undefined, tag: string): string {
  const v = first(json, tag);
  if (v === undefined || v === null) return '';
  if (typeof v === 'object' && 'Alphabetic' in (v as object)) return String((v as { Alphabetic: string }).Alphabetic ?? '');
  return String(v);
}

export function num(json: DicomJson | undefined, tag: string): number | null {
  const v = first(json, tag);
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

export function nums(json: DicomJson | undefined, tag: string): number[] {
  return (json?.[tag]?.Value ?? []).map((v) => Number(v)).filter((n) => Number.isFinite(n));
}

/** "DOE^JOHN^M" → "DOE JOHN M". */
export function formatPersonName(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\^+/g, ' ').replace(/=.*$/, '').trim();
}

/** DICOM DA "20261218" → "2026/12/18"; empty when malformed. */
export function formatDicomDate(da: string): string {
  return /^\d{8}$/.test(da) ? `${da.slice(0, 4)}/${da.slice(4, 6)}/${da.slice(6, 8)}` : da;
}

/** DICOM TM "101530.123" → "10:15:30". */
export function formatDicomTime(tm: string): string {
  const t = tm.split('.')[0];
  if (t.length >= 6) return `${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`;
  if (t.length >= 4) return `${t.slice(0, 2)}:${t.slice(2, 4)}`;
  return tm;
}

/** Age as the reference client shows it: "46 y", "8 m", "12 d". */
export function ageLabel(birthDa: string, onDate: Date): string {
  if (!/^\d{8}$/.test(birthDa)) return '';
  const b = new Date(Number(birthDa.slice(0, 4)), Number(birthDa.slice(4, 6)) - 1, Number(birthDa.slice(6, 8)));
  if (Number.isNaN(b.getTime()) || b > onDate) return '';
  let years = onDate.getFullYear() - b.getFullYear();
  const beforeBirthday = onDate.getMonth() < b.getMonth() || (onDate.getMonth() === b.getMonth() && onDate.getDate() < b.getDate());
  if (beforeBirthday) years--;
  if (years >= 2) return `${years} y`;
  const months = years * 12 + (onDate.getMonth() - b.getMonth()) - (onDate.getDate() < b.getDate() ? 1 : 0);
  if (months >= 1) return `${months} m`;
  return `${Math.max(0, Math.floor((onDate.getTime() - b.getTime()) / 86_400_000))} d`;
}

/** A DICOM UID is digits and dots only; anything else must never reach a URL. */
export function isValidUid(uid: string): boolean {
  return /^[0-9]+(\.[0-9]+)*$/.test(uid) && uid.length <= 64;
}
