export type ReportStatus = 'DRAFT' | 'SIGNED';

export interface Addendum {
  id: string;
  authorUsername: string;
  content: string;
  createdAt: string;
}

export interface Report {
  id: string;
  studyId: string;
  authorId: string;
  authorUsername: string;
  status: ReportStatus;
  /** Saved versions so far; sent back with a save or signature so a newer report is never overwritten. */
  revision?: number;
  content: string;
  impression: string | null;
  signedAt: string | null;
  createdAt: string;
  updatedAt: string;
  addenda: Addendum[];
}
