import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

/** Mirrors the API's disc burning DTOs (mnh.mri.burn.dto.BurnDtos). */
export type DiscMedia = 'CD' | 'DVD';
export type BurnStatus =
  'QUEUED' | 'PREPARING' | 'WAITING_FOR_DISC' | 'WRITING' | 'VERIFYING' | 'DONE' | 'FAILED' | 'CANCELLED';

export interface MediaOption {
  media: DiscMedia;
  label: string;
  capacityBytes: number;
  fits: boolean;
  reason: string | null;
}

export interface BurnDrive {
  id: string;
  busy: boolean;
  /** Can take a burn now (a burn station PC may be offline or have no drive). */
  ready: boolean;
  /** Why it is not ready, or the recorder's name. */
  detail: string | null;
}

export interface Burner {
  available: boolean;
  mode: 'none' | 'agent' | 'xorriso' | 'simulated' | string;
  simulated: boolean;
  message: string | null;
  drives: BurnDrive[];
}

export interface BurnJob {
  id: string;
  studyId: string;
  drive: string;
  media: DiscMedia;
  status: BurnStatus;
  stageLabel: string;
  /** What the operator must do while WAITING_FOR_DISC ("Insert a blank DVD — 1.3 GB needed"). */
  prompt: string | null;
  progress: number;
  active: boolean;
  simulated: boolean;
  cancelRequested: boolean;
  /** REPORT.PDF is on the disc (known once preparing has finished). */
  reportIncluded: boolean;
  withoutReportConfirmed: boolean;
  volumeId: string | null;
  discBytes: number | null;
  fileCount: number | null;
  errorMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface BurnPlan {
  studyId: string;
  estimatedBytes: number;
  instanceCount: number;
  recommendedMedia: DiscMedia | null;
  media: MediaOption[];
  burner: Burner;
  report: ReportOnDisc;
  activeJob: BurnJob | null;
}

/** Whether the radiology report goes on the disc (only a signed report does). */
export interface ReportOnDisc {
  status: 'NONE' | 'DRAFT' | 'SIGNED';
  included: boolean;
}

@Injectable({ providedIn: 'root' })
export class DiscBurnService {
  private readonly http = inject(HttpClient);

  plan(studyId: string): Observable<BurnPlan> {
    return this.http.get<BurnPlan>(`/api/v1/studies/${studyId}/burn/plan`);
  }

  /** {@code withoutReport} confirms an images-only disc when the report is not signed yet. */
  start(studyId: string, drive: string, media: DiscMedia, withoutReport: boolean): Observable<BurnJob> {
    return this.http.post<BurnJob>(`/api/v1/studies/${studyId}/burn`, { drive, media, withoutReport });
  }

  job(jobId: string): Observable<BurnJob> {
    return this.http.get<BurnJob>(`/api/v1/burn-jobs/${jobId}`);
  }

  /** The operator has inserted the disc: ask the drive to look again now. */
  recheck(jobId: string): Observable<BurnJob> {
    return this.http.post<BurnJob>(`/api/v1/burn-jobs/${jobId}/recheck`, {});
  }

  cancel(jobId: string): Observable<BurnJob> {
    return this.http.post<BurnJob>(`/api/v1/burn-jobs/${jobId}/cancel`, {});
  }
}

/** Decimal units, as printed on disc packaging (700 MB, 4.7 GB). */
export function discSize(bytes: number | null | undefined): string {
  if (bytes == null) return '—';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}
