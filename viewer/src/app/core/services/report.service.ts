import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Report } from '../models/report.model';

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
    payload: { content: string; impression: string | null }
  ): Observable<Report> {
    return this.http.put<Report>(this.base(studyId), payload);
  }

  signReport(studyId: string): Observable<Report> {
    return this.http.post<Report>(`${this.base(studyId)}/sign`, {});
  }

  addAddendum(studyId: string, content: string): Observable<Report> {
    return this.http.post<Report>(`${this.base(studyId)}/addenda`, { content });
  }
}
