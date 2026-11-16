import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { AiFunction, AiModelSwitch, AiPlan } from '../ai/ai-functions';
import { AnalysisJob, ModelVersion, SuggestedRegion } from '../models/analysis.model';

@Injectable({ providedIn: 'root' })
export class AnalysisService {
  private readonly http = inject(HttpClient);

  /**
   * Start an AI analysis.  `models`: AI function ids to run (see ai-functions.ts);
   * omit or pass an empty list to run every model that fits the study.
   */
  triggerAnalysis(studyId: string, models?: string[]): Observable<AnalysisJob> {
    return this.http.post<AnalysisJob>(`/api/v1/studies/${studyId}/analysis`, {
      models: models?.length ? models : null,
    });
  }

  /** Which AI models fit this study (server decides from the DICOM tags). */
  getAiPlan(studyId: string): Observable<AiPlan> {
    return this.http.get<{
      modality: string | null; regions: string[]; reason: string | null;
      functions: (Omit<AiFunction, 'typicalMinutes'> & { typical_minutes: string })[];
    }>(`/api/v1/studies/${studyId}/analysis/models`).pipe(
      map(p => ({
        modality: p.modality, regions: p.regions, reason: p.reason, fromServer: true,
        functions: p.functions.map(({ typical_minutes, ...f }) => ({ ...f, typicalMinutes: typical_minutes })),
      })),
    );
  }

  /** Every AI model with its administrator on/off switch. */
  listAiModels(): Observable<AiModelSwitch[]> {
    return this.http.get<(Omit<AiModelSwitch, 'typicalMinutes'> & { typical_minutes: string | null })[]>(
      '/api/v1/ai-models',
    ).pipe(map(list => list.map(({ typical_minutes, ...m }) => ({ ...m, typicalMinutes: typical_minutes }))));
  }

  /** Switch an AI model on or off (administrators only — enforced by the API). */
  setAiModelEnabled(id: string, enabled: boolean): Observable<AiModelSwitch> {
    return this.http.patch<Omit<AiModelSwitch, 'typicalMinutes'> & { typical_minutes: string | null }>(
      `/api/v1/ai-models/${encodeURIComponent(id)}`, { enabled },
    ).pipe(map(({ typical_minutes, ...m }) => ({ ...m, typicalMinutes: typical_minutes })));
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
