import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  CreateDicomWebTokenPayload,
  DicomWebToken,
  IssuedDicomWebToken,
} from '../models/dicomweb-token.model';

/** Roles allowed to use desktop viewers (mirrors DicomWebTokenService.ALLOWED_ROLES). */
export const SLICER_ROLES = ['ADMIN', 'RADIOLOGIST', 'ML_ENGINEER'];

/**
 * DICOMweb tokens for 3D Slicer: personal tokens for Slicer's DICOMweb browser,
 * and one-study launch tokens behind the "Open in 3D Slicer" button.
 */
@Injectable({ providedIn: 'root' })
export class DicomWebTokenService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/dicomweb-tokens';

  /** Public DICOMweb endpoint that desktop viewers connect to. */
  readonly dicomWebEndpoint = `${window.location.origin}/api/v1/dicomweb`;

  list(): Observable<DicomWebToken[]> {
    return this.http.get<DicomWebToken[]>(this.base);
  }

  create(payload: CreateDicomWebTokenPayload): Observable<IssuedDicomWebToken> {
    return this.http.post<IssuedDicomWebToken>(this.base, payload);
  }

  revoke(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }

  /**
   * One-hour, read-only token limited to a single study — or, with `seriesUids`, to
   * those series only (Slicer then downloads nothing else).
   */
  createLaunch(studyId: string, seriesUids?: string[]): Observable<IssuedDicomWebToken> {
    return this.http.post<IssuedDicomWebToken>(`${this.base}/slicer-launch`,
      seriesUids?.length ? { studyId, seriesUids } : { studyId });
  }

  /**
   * slicer:// link handled by Slicer's DICOM module (Slicer ≥ 5.2): it downloads
   * the study over DICOMweb with the bearer token and loads it.
   */
  slicerUrl(studyUid: string, token: string): string {
    const q = new URLSearchParams({
      studyUID: studyUid,
      dicomweb_endpoint: this.dicomWebEndpoint,
      access_token: token,
      bulk_retrieve: '1',
    });
    return `slicer://viewer/?${q.toString()}`;
  }
}
