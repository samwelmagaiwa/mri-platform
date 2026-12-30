import type { StudyPriority, StudyStatus } from '@mri/core/models/study.model';
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import type { DicomNode, DicomNodePermissions, DicomNodeType, EchoResult } from '@mri/features/dicom-nodes/dicom-nodes.component';

/** A server studies can be retrieved from, as every permitted user sees it (no network details). */
export interface RetrieveSource { name: string; location: string | null; autoSearch: boolean }

/** A node a study can be sent to. Only administrators are given its `address` (AE title and host). */
export interface SendDestination { name: string; location?: string | null; address?: string }

export interface RemoteStudyQuery { patientId?: string; patientName?: string; accessionNumber?: string; studyDate?: string; modality?: string }

export interface RemoteStudy {
  studyInstanceUid: string | null;
  patientId: string | null;
  patientName: string | null;
  studyDate: string | null;
  studyDescription: string | null;
  accessionNumber: string | null;
  modalitiesInStudy: string | null;
  alreadyInPacs: boolean;
  /** Left out by servers that cannot tell, and by a platform that is older than this app. */
  studyTime?: string | null;
  patientSex?: string | null;
  patientBirthDate?: string | null;
  seriesCount?: number | null;
  imageCount?: number | null;
  /** The platform's own identifier, report state and priority, when it already holds the study. */
  studyId?: string | null;
  status?: StudyStatus | null;
  priority?: StudyPriority | null;
}

export interface RetrieveJob { jobId: string; state: string; progress: number; error: string | null; streamed?: boolean }

/** What an administrator of the other server has to enter so that it accepts us. */
export interface OwnDicomAddress { aeTitle: string | null; hostIp: string | null; hostName: string | null; port: number; warnings: string[] }

export interface SaveServer {
  name: string; aet: string; host: string; port: number; manufacturer: string | null; nodeType: DicomNodeType;
  location: string; autoSearch: boolean;
  allowStore: boolean; allowWorklist: boolean; allowFind: boolean; allowMove: boolean; allowGet: boolean; allowStorageCommitment: boolean;
}

export type ServerNode = DicomNode & { location?: string | null; autoSearch?: boolean };

const BASE = '/api/v1/dicom-nodes';
const node = (name: string) => `${BASE}/${encodeURIComponent(name)}`;

/** The platform's DICOM node endpoints (the PACS does the DICOM work; this client only asks it to). */
@Injectable({ providedIn: 'root' })
export class DicomServersApi {
  private readonly http = inject(HttpClient);

  /** Administrators only. */
  list(): Observable<ServerNode[]> {
    return this.http.get<ServerNode[]>(BASE);
  }

  /**
   * The servers to search. Administrators read them from the node list, which every server version has; others use the
   * reduced list that carries no network details.
   */
  sources(admin: boolean): Observable<RetrieveSource[]> {
    if (!admin) return this.http.get<RetrieveSource[]>(`${BASE}/sources`);
    return this.list().pipe(map((all) => all
      .filter((n) => n.nodeType === 'REMOTE_PACS' || n.nodeType === 'WORKSTATION')
      .map((n) => ({ name: n.name, location: n.location ?? null, autoSearch: n.autoSearch !== false }))));
  }

  /** Where a study can be sent. Same split as `sources`: only administrators read the node list itself. */
  destinations(admin: boolean): Observable<SendDestination[]> {
    if (!admin) return this.http.get<SendDestination[]>(`${BASE}/destinations`);
    return this.list().pipe(map((all) => all
      .filter((n) => n.nodeType !== 'PRINTER')
      .map((n) => ({ name: n.name, address: `${n.aet} @ ${n.host}:${n.port}` }))));
  }

  save(previousName: string | null, body: SaveServer): Observable<ServerNode> {
    return previousName === null ? this.http.post<ServerNode>(BASE, body) : this.http.put<ServerNode>(node(previousName), body);
  }

  delete(name: string): Observable<void> {
    return this.http.delete<void>(node(name));
  }

  echo(name: string): Observable<EchoResult> {
    return this.http.post<EchoResult>(`${node(name)}/echo`, {});
  }

  ownAddress(): Observable<OwnDicomAddress> {
    return this.http.get<OwnDicomAddress>('/api/v1/pacs-connection');
  }

  query(name: string, query: RemoteStudyQuery): Observable<RemoteStudy[]> {
    return this.http.post<RemoteStudy[]>(`${node(name)}/query`, query);
  }

  retrieve(name: string, studyInstanceUid: string): Observable<RetrieveJob> {
    return this.http.post<RetrieveJob>(`${node(name)}/retrieve`, { studyInstanceUid });
  }

  /** Files a study that has just arrived, so it can be opened at once. */
  register(studyInstanceUid: string): Observable<{ studyId: string }> {
    return this.http.post<{ studyId: string }>(`${BASE}/received`, { studyInstanceUid });
  }

  job(jobId: string): Observable<RetrieveJob> {
    return this.http.get<RetrieveJob>(`${BASE}/jobs/${encodeURIComponent(jobId)}`);
  }
}

export type { DicomNodePermissions };
