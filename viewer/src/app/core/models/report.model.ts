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
  content: string;
  impression: string | null;
  signedAt: string | null;
  createdAt: string;
  updatedAt: string;
  addenda: Addendum[];
}
