import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface CorrectPatientRequest {
  patientId: string;
  familyName: string;
  givenName?: string;
  birthDate?: string | null;
  sex?: string | null;
  reason: string;
}

export interface CorrectionResult {
  studyId: string;
  relatedStudyId: string | null;
  orthancStudyId: string | null;
  message: string;
}

/** Study corrections (patient fix, merge, split). The API enforces roles, signed-report and AI-running guards. */
@Injectable({ providedIn: 'root' })
export class CorrectionService {
  private readonly http = inject(HttpClient);

  correctPatient(studyId: string, req: CorrectPatientRequest): Observable<CorrectionResult> {
    return this.http.post<CorrectionResult>(`/api/v1/studies/${studyId}/corrections/patient`, req);
  }

  merge(studyId: string, sourceStudyId: string, reason: string): Observable<CorrectionResult> {
    return this.http.post<CorrectionResult>(`/api/v1/studies/${studyId}/corrections/merge`, { sourceStudyId, reason });
  }

  split(studyId: string, seriesIds: string[], reason: string): Observable<CorrectionResult> {
    return this.http.post<CorrectionResult>(`/api/v1/studies/${studyId}/corrections/split`, { seriesIds, reason });
  }
}
