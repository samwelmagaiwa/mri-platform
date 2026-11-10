import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AnalysisJob, ModelVersion, SuggestedRegion } from '../models/analysis.model';

@Injectable({ providedIn: 'root' })
export class AnalysisService {
  private readonly http = inject(HttpClient);

  triggerAnalysis(studyId: string): Observable<AnalysisJob> {
    return this.http.post<AnalysisJob>(`/api/v1/studies/${studyId}/analysis`, {});
  }

  getLatestJob(studyId: string): Observable<AnalysisJob> {
    return this.http.get<AnalysisJob>(`/api/v1/studies/${studyId}/analysis/latest`);
  }

  getRegions(studyId: string, jobId: string): Observable<SuggestedRegion[]> {
    return this.http.get<SuggestedRegion[]>(
      `/api/v1/studies/${studyId}/analysis/${jobId}/regions`
    );
  }

  reviewRegion(
    regionId: string,
    decision: 'ACCEPTED' | 'REJECTED' | 'EDITED',
    editedGeometry?: string
  ): Observable<SuggestedRegion> {
    return this.http.patch<SuggestedRegion>(`/api/v1/regions/${regionId}/review`, {
      decision,
      editedGeometry: editedGeometry ?? null,
    });
  }

  listModelVersions(): Observable<ModelVersion[]> {
    return this.http.get<ModelVersion[]>('/api/v1/model-versions');
  }

  listApprovedModels(): Observable<ModelVersion[]> {
    return this.http.get<ModelVersion[]>('/api/v1/model-versions/approved');
  }

  createModelVersion(payload: {
    name: string;
    version: string;
    description?: string;
  }): Observable<ModelVersion> {
    return this.http.post<ModelVersion>('/api/v1/model-versions', payload);
  }

  updateModelStatus(id: string, status: string): Observable<ModelVersion> {
    return this.http.patch<ModelVersion>(`/api/v1/model-versions/${id}/status`, { status });
  }
}
