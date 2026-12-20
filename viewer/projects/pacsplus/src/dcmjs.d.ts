/** dcmjs ships no type declarations; only the small surface the viewer uses is described here. */
declare module '@dcmjs-org/dcmjs' {
  export type Dataset = Record<string, unknown> & { _meta?: unknown };
  export const data: {
    DicomMetaDictionary: {
      uid(): string;
      naturalizeDataset(dict: unknown): Dataset;
      denaturalizeDataset(dataset: unknown): unknown;
    };
    DicomMessage: {
      readFile(buffer: ArrayBuffer, options?: Record<string, unknown>): { meta: unknown; dict: unknown };
    };
    /** Returns a DicomDict; `write()` yields the Part 10 file bytes. */
    datasetToDict(dataset: Dataset): { write(): ArrayBuffer };
  };
}
