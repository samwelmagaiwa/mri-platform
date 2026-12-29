import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

export const FREQUENCIES = ['MONTHLY', 'WEEKLY', 'DAILY'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/** `weekday` is 1 (Monday) to 7 and counts when weekly; `monthDay` is 1 to 28 and counts when monthly. */
export interface BackupPlan { enabled: boolean; frequency: Frequency; time: string; weekday: number; monthDay: number }

/** `records` is the database and the settings file; `images` the MRI images and their index. */
export interface BackupConfig { records: BackupPlan; images: BackupPlan; keepDays: number; keepCount: number }

export type BackupKind = 'records' | 'images';
export type BackupScope = 'RECORDS' | 'IMAGES' | 'ALL';

export interface BackupRun {
  id: string;
  what: BackupKind;
  trigger: 'SCHEDULED' | 'MANUAL';
  requestedBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  status: 'SUCCEEDED' | 'FAILED';
  sizeBytes: number | null;
  message: string | null;
}

export interface BackupStatus {
  agentSeenAt: string | null;
  encrypted: boolean;
  timeZone: string | null;
  running: { what: BackupKind; startedAt: string } | null;
  plans: Partial<Record<BackupKind, { nextRunAt: string | null; lastSuccessAt: string | null }>>;
  runs: BackupRun[];
  freeBytes: number | null;
  offsiteFetchedAt: string | null;
}

export interface BackupView {
  config: BackupConfig;
  customised: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  status: BackupStatus;
  agentOnline: boolean;
  pending: { id: string; what: 'records' | 'images' | 'all'; requestedBy: string | null; requestedAt: string } | null;
}

const BASE = '/api/v1/admin/backups';

/** The administrator's backup endpoints. The server's own backup service does the work; this only asks and reads. */
@Injectable({ providedIn: 'root' })
export class BackupApi {
  private readonly http = inject(HttpClient);

  view(): Observable<BackupView> {
    return this.http.get<BackupView>(BASE);
  }

  save(config: BackupConfig): Observable<BackupView> {
    return this.http.put<BackupView>(`${BASE}/config`, config);
  }

  run(what: BackupScope): Observable<BackupView> {
    return this.http.post<BackupView>(`${BASE}/runs`, { what });
  }
}
