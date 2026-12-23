import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

/** One patient an administrator has assigned to a doctor. */
export interface PatientAccess {
  id: string;
  clinicianId: string;
  patientId: string;
  grantedBy: string;
  grantedAt: string;
}

/** Longest patient ID accepted (a DICOM LO value is at most 64 characters). */
export const MAX_PATIENT_ID = 64;

/** The patient ID as it will be stored, or null when it is empty, too long or has control characters. */
export function cleanPatientId(raw: string): string | null {
  const id = raw.trim();
  // eslint-disable-next-line no-control-regex
  return id.length > 0 && id.length <= MAX_PATIENT_ID && !/[\u0000-\u001f\u007f\\]/.test(id) ? id : null;
}

/** Administrator side of the doctor portal: which patients each doctor may see. */
@Injectable({ providedIn: 'root' })
export class ClinicianAccessService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/admin/clinician-access';

  /** Patients assigned to one doctor, oldest assignment first. */
  forClinician(clinicianId: string): Observable<PatientAccess[]> {
    return this.http.get<PatientAccess[]>(this.base).pipe(
      map((all) => all.filter((a) => a.clinicianId === clinicianId)
        .sort((a, b) => a.grantedAt.localeCompare(b.grantedAt))),
    );
  }

  grant(clinicianId: string, patientId: string): Observable<PatientAccess> {
    return this.http.post<PatientAccess>(this.base, { clinicianId, patientId });
  }

  revoke(accessId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${encodeURIComponent(accessId)}`);
  }
}
