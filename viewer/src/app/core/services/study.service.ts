import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  Department, FhirOrder, ResearchExportRequest, ReportTemplate,
  ShareLink, StudyDetail, StudyPriority, StudySummary, StudyWorklist
} from '../models/study.model';

@Injectable({ providedIn: 'root' })
export class StudyService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/studies';

  getWorklist(params: {
    status?: string;
    modality?: string;
    q?: string;
    priority?: string;
    departmentId?: string;
    patientId?: string;
    page?: number;
    size?: number;
    sort?: string;
  }): Observable<StudyWorklist> {
    let httpParams = new HttpParams();
    if (params.status) httpParams = httpParams.set('status', params.status);
    if (params.modality) httpParams = httpParams.set('modality', params.modality);
    if (params.q) httpParams = httpParams.set('q', params.q);
    if (params.priority) httpParams = httpParams.set('priority', params.priority);
    if (params.departmentId) httpParams = httpParams.set('departmentId', params.departmentId);
    if (params.patientId) httpParams = httpParams.set('patientId', params.patientId);
    if (params.page != null) httpParams = httpParams.set('page', params.page);
    if (params.size != null) httpParams = httpParams.set('size', params.size);
    if (params.sort) httpParams = httpParams.set('sort', params.sort);
    return this.http.get<StudyWorklist>(this.base, { params: httpParams });
  }

  getStudy(id: string): Observable<StudyDetail> {
    return this.http.get<StudyDetail>(`${this.base}/${id}`);
  }

  setPriority(id: string, priority: StudyPriority): Observable<StudySummary> {
    return this.http.patch<StudySummary>(`${this.base}/${id}/priority`, null,
      { params: { priority } });
  }

  softDelete(id: string): Observable<StudySummary> {
    return this.http.post<StudySummary>(`${this.base}/${id}/soft-delete`, null);
  }

  restore(id: string): Observable<StudySummary> {
    return this.http.post<StudySummary>(`${this.base}/${id}/restore`, null);
  }

  deleteStudy(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }

  // ── Share links ─────────────────────────────────────────────────────────────
  createShareLink(studyId: string): Observable<ShareLink> {
    return this.http.post<ShareLink>(`${this.base}/${studyId}/share-links`, null);
  }

  listShareLinks(studyId: string): Observable<ShareLink[]> {
    return this.http.get<ShareLink[]>(`${this.base}/${studyId}/share-links`);
  }

  revokeShareLink(studyId: string, linkId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${studyId}/share-links/${linkId}`);
  }

  // ── C-STORE send ─────────────────────────────────────────────────────────────
  sendStudy(studyId: string, nodeName: string): Observable<unknown> {
    return this.http.post(`${this.base}/${studyId}/send`, null, { params: { nodeName } });
  }

  // ── PDF download ─────────────────────────────────────────────────────────────
  downloadReportPdf(studyId: string): Observable<Blob> {
    return this.http.get(`/api/v1/studies/${studyId}/report/pdf`, { responseType: 'blob' });
  }
}

// ── Report templates ──────────────────────────────────────────────────────────
@Injectable({ providedIn: 'root' })
export class ReportTemplateService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/report-templates';

  list(modality?: string): Observable<ReportTemplate[]> {
    let p = new HttpParams();
    if (modality) p = p.set('modality', modality);
    return this.http.get<ReportTemplate[]>(this.base, { params: p });
  }

  create(req: { name: string; modality?: string; body: string }): Observable<ReportTemplate> {
    return this.http.post<ReportTemplate>(this.base, req);
  }

  update(id: string, req: { name: string; modality?: string; body: string }): Observable<ReportTemplate> {
    return this.http.put<ReportTemplate>(`${this.base}/${id}`, req);
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }
}

// ── FHIR orders ───────────────────────────────────────────────────────────────
@Injectable({ providedIn: 'root' })
export class FhirOrderService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/fhir-orders';

  listAll(): Observable<FhirOrder[]> { return this.http.get<FhirOrder[]>(this.base); }
  listPending(): Observable<FhirOrder[]> { return this.http.get<FhirOrder[]>(`${this.base}/pending`); }
  match(orderId: string, studyId: string): Observable<FhirOrder> {
    return this.http.patch<FhirOrder>(`${this.base}/${orderId}/match`, null, { params: { studyId } });
  }
}

// ── Departments ───────────────────────────────────────────────────────────────
@Injectable({ providedIn: 'root' })
export class DepartmentService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/departments';

  list(): Observable<Department[]> { return this.http.get<Department[]>(this.base); }

  create(req: { name: string; code: string }): Observable<Department> {
    return this.http.post<Department>(this.base, req);
  }

  delete(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/${id}`); }
}

// ── Research exports ─────────────────────────────────────────────────────────
@Injectable({ providedIn: 'root' })
export class ResearchExportService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/research-exports';

  mine(): Observable<ResearchExportRequest[]> { return this.http.get<ResearchExportRequest[]>(`${this.base}/mine`); }
  pending(): Observable<ResearchExportRequest[]> { return this.http.get<ResearchExportRequest[]>(`${this.base}/pending`); }

  submit(req: { studyIds: string[]; purpose: string }): Observable<ResearchExportRequest> {
    return this.http.post<ResearchExportRequest>(this.base, req);
  }

  review(id: string, approve: boolean): Observable<ResearchExportRequest> {
    return this.http.patch<ResearchExportRequest>(`${this.base}/${id}/review`, null, { params: { approve } });
  }
}

// ── Notification preferences ──────────────────────────────────────────────────
@Injectable({ providedIn: 'root' })
export class NotificationPrefService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/me/notification-preferences';

  get(): Observable<{ emailOnReportSigned: boolean; emailOnStatArrived: boolean }> {
    return this.http.get<any>(this.base);
  }

  update(req: { emailOnReportSigned: boolean; emailOnStatArrived: boolean }): Observable<unknown> {
    return this.http.put(this.base, req);
  }
}
