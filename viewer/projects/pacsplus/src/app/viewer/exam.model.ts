/** In-memory model of the exams open in one viewer window. No patient data is persisted. */

export interface ViewImage {
  imageId: string;
  sopUid: string;
  instanceNumber: number;
  /** ImagePositionPatient, when the instance carries one. */
  position: number[] | null;
  sliceLocation: number | null;
  sliceThickness: number | null;
  frames: number;
  /** DICOM JSON of the instance (server exams only), for the DICOM Header dialog. */
  meta?: Record<string, { vr: string; Value?: unknown[] } | undefined>;
}

export interface ViewSeries {
  /** Unique across the window: `${examKey}/${seriesUid}`. */
  key: string;
  examKey: string;
  seriesUid: string;
  number: number;
  modality: string;
  description: string;
  images: ViewImage[];
  frameOfReferenceUid: string;
  /** ImageOrientationPatient (6 numbers) of the first image, or null. */
  orientation: number[] | null;
  rows: number;
  columns: number;
  pixelSpacing: [number, number] | null;
}

export interface ViewExam {
  key: string;
  /** Platform study id; null for a study read from a DICOM CD / folder. */
  studyId: string | null;
  studyUid: string;
  patientId: string;
  patientName: string;
  sex: string;
  birthDate: string;
  studyDate: string;
  studyTime: string;
  description: string;
  accession: string;
  institution: string;
  modality: string;
  series: ViewSeries[];
  /** Segmentation objects (AI findings) stored with the exam; they are not image series. */
  segSeries?: { seriesUid: string; description: string }[];
  local: boolean;
}

export function examTitle(e: ViewExam): string {
  return `${e.patientId} ${e.patientName} ${e.studyDate}`.trim();
}
