import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { StudyDetail, StudySummary, StudyWorklist } from '../models/study.model';

@Injectable({ providedIn: 'root' })
export class StudyService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/studies';

  getWorklist(params: {
    status?: string;
    modality?: string;
    q?: string;
    page?: number;
    size?: number;
    sort?: string;
  }): Observable<StudyWorklist> {
    let httpParams = new HttpParams();
    if (params.status) httpParams = httpParams.set('status', params.status);
    if (params.modality) httpParams = httpParams.set('modality', params.modality);
    if (params.q) httpParams = httpParams.set('q', params.q);
    if (params.page != null) httpParams = httpParams.set('page', params.page);
    if (params.size != null) httpParams = httpParams.set('size', params.size);
    if (params.sort) httpParams = httpParams.set('sort', params.sort);
    return this.http.get<StudyWorklist>(this.base, { params: httpParams });
  }

  getStudy(id: string): Observable<StudyDetail> {
    return this.http.get<StudyDetail>(`${this.base}/${id}`);
  }

  deleteStudy(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }
}
