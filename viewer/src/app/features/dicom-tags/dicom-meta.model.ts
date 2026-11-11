/** Raw WADO-RS metadata JSON value for one tag. */
export interface DicomJsonValue {
  vr: string;
  Value?: unknown[];
  InlineBinary?: string;
  BulkDataURI?: string;
}

/** Parsed, display-ready representation of one DICOM tag. */
export interface DicomTag {
  tag: string;      // "00100010"
  display: string;  // "(0010,0010)"
  keyword: string;  // "Patient Name"  or "(unknown)"
  vr: string;       // "PN"
  value: string;    // human-readable decoded value
  section: string;  // "Patient"
  raw: unknown[];   // original Value array for copy-to-clipboard
}

/** One group of tags belonging to the same section. */
export interface DicomSection {
  name: string;
  tags: DicomTag[];
  collapsed: boolean;
}

/** Metadata for one series. `hasMetadata` is false when only platform data is available (no DICOM UIDs). */
export interface SeriesMeta {
  seriesInstanceUid: string;
  seriesNumber: number | null;
  description: string;
  modality: string;
  instanceCount: number;
  firstSopInstanceUid: string;
  thumbnailUrl: string;
  /** true when WADO-RS metadata can be fetched for this series */
  hasMetadata: boolean;
}
