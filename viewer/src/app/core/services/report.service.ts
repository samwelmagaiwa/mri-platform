import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Report } from '../models/report.model';

/** Who is editing a report. */
export interface ReportLock {
  locked: boolean;
  mine: boolean;
  holder: string | null;
  expiresAt: string | null;
}

@Injectable({ providedIn: 'root' })
export class ReportService {
  private readonly http = inject(HttpClient);

  private base(studyId: string) {
    return `/api/v1/studies/${studyId}/report`;
  }

  /** The study's report, or null when none has been written yet (API answers 204). */
  getReport(studyId: string): Observable<Report | null> {
    return this.http.get<Report | null>(this.base(studyId));
  }

  saveReport(
    studyId: string,
    payload: { content: string; impression: string | null; baseRevision?: number }
  ): Observable<Report> {
    return this.http.put<Report>(this.base(studyId), payload);
  }

  signReport(studyId: string, baseRevision?: number): Observable<Report> {
    return this.http.post<Report>(`${this.base(studyId)}/sign`, { baseRevision });
  }

  lockState(studyId: string): Observable<ReportLock> {
    return this.http.get<ReportLock>(`${this.base(studyId)}/lock`);
  }

  /** Takes or renews the report for this user; fails with 423 while somebody else is writing it. */
  claimLock(studyId: string): Observable<ReportLock> {
    return this.http.put<ReportLock>(`${this.base(studyId)}/lock`, {});
  }

  releaseLock(studyId: string): Observable<void> {
    return this.http.delete<void>(`${this.base(studyId)}/lock`);
  }

  addAddendum(studyId: string, content: string): Observable<Report> {
    return this.http.post<Report>(`${this.base(studyId)}/addenda`, { content });
  }
}
