import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  Department, DownloadTicket, FhirOrder, HisReportAnswer, HisWorklistPage, ModalityCount,
  ResearchExportRequest, ReportPhrase, ReportTemplate, TemplateSection,
  ShareLink, StudyDetail, StudyPriority, StudySendJob, StudySummary, StudyWorklist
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
    fromDate?: string;
    toDate?: string;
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
    if (params.fromDate) httpParams = httpParams.set('fromDate', params.fromDate);
    if (params.toDate) httpParams = httpParams.set('toDate', params.toDate);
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

  getModalityCounts(): Observable<ModalityCount[]> {
    return this.http.get<ModalityCount[]>('/api/v1/worklist/modality-counts');
  }

  /**
   * Live radiology orders from the Jeeva HIS API.
   * Pass an optional date in YYYYMMDD format; defaults to today on the server.
   */
  getHisWorklist(date?: string): Observable<HisWorklistPage> {
    let params = new HttpParams();
    if (date) params = params.set('date', date.replace(/-/g, ''));
    return this.http.get<HisWorklistPage>('/api/v1/worklist/external', { params });
  }

  /** Live HIS orders for several days (yyyy-MM-dd, both included; one request covers at most 100). */
  getHisWorklistRange(from: string, to: string): Observable<HisWorklistPage> {
    const params = new HttpParams().set('from', from.replace(/-/g, '')).set('to', to.replace(/-/g, ''));
    return this.http.get<HisWorklistPage>('/api/v1/worklist/external', { params });
  }

  /** The HIS report of one ordered test (date as yyyy-MM-dd). */
  getHisReport(orderNumber: string, testCode?: string, orderDate?: string | null): Observable<HisReportAnswer> {
    let params = new HttpParams().set('orderNumber', orderNumber);
    if (testCode) params = params.set('testCode', testCode);
    if (orderDate) params = params.set('orderDate', orderDate.replace(/-/g, ''));
    return this.http.get<HisReportAnswer>('/api/v1/worklist/external/report', { params });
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

  /** Which study a share-link token (from `/share/<token>`) was issued for. Needs a signed-in user. */
  resolveShareLink(token: string): Observable<{ studyId: string }> {
    return this.http.post<{ studyId: string }>('/api/v1/share-links/resolve', { token });
  }

  listShareLinks(studyId: string): Observable<ShareLink[]> {
    return this.http.get<ShareLink[]>(`${this.base}/${studyId}/share-links`);
  }

  revokeShareLink(studyId: string, linkId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${studyId}/share-links/${linkId}`);
  }

  // ── C-STORE send ─────────────────────────────────────────────────────────────
  /** Queues the send; the job answered is usually still pending, see {@link listSendJobs}. */
  sendStudy(studyId: string, nodeName: string): Observable<StudySendJob> {
    return this.http.post<StudySendJob>(`${this.base}/${studyId}/send`, null, { params: { nodeName } });
  }

  /** The study's send jobs, newest first. */
  listSendJobs(studyId: string): Observable<StudySendJob[]> {
    return this.http.get<StudySendJob[]>(`${this.base}/${studyId}/send`);
  }

  // ── PDF download ─────────────────────────────────────────────────────────────
  /** Signed report PDF. `inline` = opened for printing (audited as REPORT_PDF_PRINTED). */
  downloadReportPdf(studyId: string, inline = false): Observable<Blob> {
    return this.http.get(`/api/v1/studies/${studyId}/report/pdf`, {
      responseType: 'blob',
      params: inline ? { inline: true } : {},
    });
  }

  // ── DICOM download ───────────────────────────────────────────────────────────
  /** One-time (60 s) link that streams the study's original images as a ZIP. */
  studyDownloadTicket(studyId: string, format: 'ARCHIVE' | 'DICOMDIR'): Observable<DownloadTicket> {
    return this.http.post<DownloadTicket>(`${this.base}/${studyId}/download-ticket`, null, { params: { format } });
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

  /** Send `sections` for a structured template (the server derives `body`), or only `body` for a flat one. */
  create(req: { name: string; modality?: string; body?: string; sections?: TemplateSection[] }): Observable<ReportTemplate> {
    return this.http.post<ReportTemplate>(this.base, req);
  }

  update(id: string, req: { name: string; modality?: string; body?: string; sections?: TemplateSection[] }): Observable<ReportTemplate> {
    return this.http.put<ReportTemplate>(`${this.base}/${id}`, req);
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }
}

// ── Report phrases (macros) ───────────────────────────────────────────────────
@Injectable({ providedIn: 'root' })
export class ReportPhraseService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/report-phrases';

  list(modality?: string): Observable<ReportPhrase[]> {
    let p = new HttpParams();
    if (modality) p = p.set('modality', modality);
    return this.http.get<ReportPhrase[]>(this.base, { params: p });
  }

  create(req: { shortcut: string; text: string; modality?: string | null; region?: string | null }): Observable<ReportPhrase> {
    return this.http.post<ReportPhrase>(this.base, req);
  }

  update(id: string, req: { shortcut: string; text: string; modality?: string | null; region?: string | null }): Observable<ReportPhrase> {
    return this.http.put<ReportPhrase>(`${this.base}/${id}`, req);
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

  listMine(): Observable<ResearchExportRequest[]> { return this.http.get<ResearchExportRequest[]>(`${this.base}/mine`); }
  listPending(): Observable<ResearchExportRequest[]> { return this.http.get<ResearchExportRequest[]>(`${this.base}/pending`); }
  /** Admin: every request, newest first. */
  listAll(): Observable<ResearchExportRequest[]> { return this.http.get<ResearchExportRequest[]>(this.base); }

  /** `studies`: accession numbers, Study Instance UIDs or platform study ids. */
  submit(req: { title: string; purpose: string; criteria: string; studies: string[] }): Observable<ResearchExportRequest> {
    return this.http.post<ResearchExportRequest>(this.base, req);
  }

  review(id: string, approve: boolean, comment: string): Observable<ResearchExportRequest> {
    return this.http.patch<ResearchExportRequest>(`${this.base}/${id}/review`, { approve, comment });
  }

  retry(id: string): Observable<ResearchExportRequest> {
    return this.http.post<ResearchExportRequest>(`${this.base}/${id}/retry`, null);
  }

  downloadTicket(id: string): Observable<DownloadTicket> {
    return this.http.post<DownloadTicket>(`${this.base}/${id}/download-ticket`, null);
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
