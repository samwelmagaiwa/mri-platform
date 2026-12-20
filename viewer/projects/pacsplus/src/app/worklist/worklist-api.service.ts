import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import type { StudyWorklist } from '@mri/core/models/study.model';

export interface SortSpec {
  field: string;
  dir: 'asc' | 'desc';
}

export interface WorklistQuery {
  q?: string;
  status?: string;
  modality?: string;
  priority?: string;
  departmentId?: string;
  patientId?: string;
  fromDate?: string;
  toDate?: string;
  page: number;
  size: number;
  sorts: SortSpec[];
}

/** Worklist query with several sort keys (the shared StudyService only supports one). */
@Injectable({ providedIn: 'root' })
export class WorklistApi {
  private readonly http = inject(HttpClient);

  query(q: WorklistQuery): Observable<StudyWorklist> {
    let params = new HttpParams().set('page', q.page).set('size', q.size);
    for (const key of ['q', 'status', 'modality', 'priority', 'departmentId', 'patientId', 'fromDate', 'toDate'] as const) {
      const v = q[key];
      if (v) params = params.set(key, v);
    }
    for (const s of q.sorts) params = params.append('sort', `${s.field},${s.dir}`);
    return this.http.get<StudyWorklist>('/api/v1/studies', { params });
  }
}
