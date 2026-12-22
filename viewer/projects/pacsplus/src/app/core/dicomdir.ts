import * as dicomParser from 'dicom-parser';

export interface CdImage {
  /** Path relative to the folder root, forward slashes. */
  relPath: string;
  sopUid: string;
  instanceNumber: number;
  /** Number of frames of a multi-frame file; absent (one frame) for a DICOMDIR entry. */
  frames?: number;
}

export interface CdSeries {
  uid: string;
  number: number;
  modality: string;
  description: string;
  images: CdImage[];
}

export interface CdStudy {
  uid: string;
  date: string;
  time: string;
  description: string;
  accession: string;
  series: CdSeries[];
}

export interface CdPatient {
  id: string;
  name: string;
  sex: string;
  birthDate: string;
  studies: CdStudy[];
}

const MAX_RECORDS = 200_000;

/**
 * Parses a DICOMDIR (media storage directory) into patient / study / series / image.
 * `baseDir` is the DICOMDIR's folder relative to the picked root ('' when it sits at the root).
 * Records are hierarchical by order: an IMAGE record belongs to the SERIES record before it, etc.
 */
export function parseDicomDir(bytes: Uint8Array, baseDir = ''): CdPatient[] {
  const ds = dicomParser.parseDicom(bytes);
  const seq = ds.elements['x00041220'];
  const items = seq?.items ?? [];
  if (items.length > MAX_RECORDS) throw new Error('DICOMDIR is too large.');

  const patients: CdPatient[] = [];
  let patient: CdPatient | null = null;
  let study: CdStudy | null = null;
  let series: CdSeries | null = null;

  for (const item of items) {
    const r = item.dataSet;
    if (!r) continue;
    const type = (r.string('x00041430') ?? '').trim().toUpperCase();
    switch (type) {
      case 'PATIENT':
        patient = { id: (r.string('x00100020') ?? '').trim(), name: (r.string('x00100010') ?? '').trim(), sex: (r.string('x00100040') ?? '').trim(), birthDate: (r.string('x00100030') ?? '').trim(), studies: [] };
        patients.push(patient);
        study = null; series = null;
        break;
      case 'STUDY':
        if (!patient) { patient = { id: '', name: '', sex: '', birthDate: '', studies: [] }; patients.push(patient); }
        study = { uid: (r.string('x0020000d') ?? '').trim(), date: (r.string('x00080020') ?? '').trim(), time: (r.string('x00080030') ?? '').trim(), description: (r.string('x00081030') ?? '').trim(), accession: (r.string('x00080050') ?? '').trim(), series: [] };
        patient.studies.push(study);
        series = null;
        break;
      case 'SERIES':
        if (!study) break;
        series = { uid: (r.string('x0020000e') ?? '').trim(), number: Number(r.string('x00200011') ?? 0) || 0, modality: (r.string('x00080060') ?? '').trim(), description: '', images: [] };
        study.series.push(series);
        break;
      case 'IMAGE': {
        if (!series) break;
        const rel = safeRelPath(r.string('x00041500') ?? '', baseDir);
        if (!rel) break;
        series.images.push({
          relPath: rel,
          sopUid: (r.string('x00081155') ?? '').trim(),
          instanceNumber: Number(r.string('x00200013') ?? 0) || 0,
        });
        break;
      }
      default:
        break;
    }
  }
  for (const p of patients) for (const s of p.studies) for (const se of s.series) {
    se.images.sort((a, b) => a.instanceNumber - b.instanceNumber);
  }
  return patients.filter((p) => p.studies.length > 0);
}

/** ReferencedFileID is backslash-separated components; reject anything that could leave the folder. */
export function safeRelPath(referencedFileId: string, baseDir: string): string | null {
  const parts = referencedFileId.split('\\').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..' || /[:*?"<>|\0]/.test(p))) return null;
  return [baseDir, ...parts].filter(Boolean).join('/');
}
