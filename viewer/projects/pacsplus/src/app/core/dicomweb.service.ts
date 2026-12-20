import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, Subject, catchError, map, mergeMap, of } from 'rxjs';
import { DicomJson, Tag, ageLabel, isValidUid, num, str } from './dicom-json';

export interface SeriesSummary {
  seriesUid: string;
  seriesNumber: number;
  modality: string;
  description: string;
  instanceCount: number;
}

export interface Demographics {
  sex: string;
  birthDate: string;
}

const DEMOGRAPHICS_CONCURRENCY = 4;

/** DICOMweb access through the platform's JWT-gated proxy (relative URLs; the host adds the auth). */
@Injectable({ providedIn: 'root' })
export class DicomWebService {
  private readonly http = inject(HttpClient);
  readonly base = '/api/v1/dicomweb';

  private readonly demographicsCache = new Map<string, Demographics>();
  private readonly requested = new Set<string>();
  private readonly queue = new Subject<string>();
  /** Bumped when new demographics arrive, so computed values that read the cache refresh. */
  readonly demographicsVersion = signal(0);
  private dirty = false;

  constructor() {
    this.queue.pipe(
      mergeMap((uid) => this.fetchDemographics(uid).pipe(map((d) => ({ uid, d }))), DEMOGRAPHICS_CONCURRENCY),
    ).subscribe(({ uid, d }) => {
      this.demographicsCache.set(uid, d);
      if (!this.dirty) {
        this.dirty = true;
        queueMicrotask(() => { this.dirty = false; this.demographicsVersion.update((v) => v + 1); });
      }
    });
  }

  /** Sex / birth date for a study, fetched lazily (the worklist DTO does not carry them). */
  demographicsFor(studyUid: string | null): Demographics | null {
    if (!studyUid || !isValidUid(studyUid)) return null;
    this.demographicsVersion(); // dependency for computed/templates
    const hit = this.demographicsCache.get(studyUid);
    if (hit) return hit;
    if (!this.requested.has(studyUid)) {
      this.requested.add(studyUid);
      this.queue.next(studyUid);
    }
    return null;
  }

  ageFor(studyUid: string | null, studyDate: string | null): string {
    const d = this.demographicsFor(studyUid);
    return d ? ageLabel(d.birthDate, studyDate ? new Date(studyDate) : new Date()) : '';
  }

  private fetchDemographics(uid: string): Observable<Demographics> {
    const params = new HttpParams().set('StudyInstanceUID', uid).append('includefield', Tag.PatientSex).append('includefield', Tag.PatientBirthDate);
    return this.http.get<DicomJson[]>(`${this.base}/studies`, { params }).pipe(
      map((arr) => ({ sex: str(arr[0], Tag.PatientSex), birthDate: str(arr[0], Tag.PatientBirthDate) })),
      catchError(() => of({ sex: '', birthDate: '' })),
    );
  }

  listSeries(studyUid: string): Observable<SeriesSummary[]> {
    if (!isValidUid(studyUid)) return of([]);
    return this.http.get<DicomJson[]>(`${this.base}/studies/${studyUid}/series`).pipe(
      map((arr) => arr.map((s) => ({
        seriesUid: str(s, Tag.SeriesInstanceUid),
        seriesNumber: num(s, Tag.SeriesNumber) ?? 0,
        modality: str(s, Tag.Modality),
        description: str(s, Tag.SeriesDescription),
        instanceCount: num(s, Tag.NumberOfSeriesRelatedInstances) ?? 0,
      })).filter((s) => isValidUid(s.seriesUid)).sort((a, b) => a.seriesNumber - b.seriesNumber)),
    );
  }

  /** Per-instance metadata of one series (WADO-RS metadata). */
  getSeriesMetadata(studyUid: string, seriesUid: string): Observable<DicomJson[]> {
    if (!isValidUid(studyUid) || !isValidUid(seriesUid)) return of([]);
    return this.http.get<DicomJson[]>(`${this.base}/studies/${studyUid}/series/${seriesUid}/metadata`);
  }

  /** All study-level attributes, for the DICOM header dialog. */
  getStudyAttributes(studyUid: string): Observable<DicomJson | null> {
    if (!isValidUid(studyUid)) return of(null);
    const params = new HttpParams().set('StudyInstanceUID', studyUid).set('includefield', 'all');
    return this.http.get<DicomJson[]>(`${this.base}/studies`, { params }).pipe(map((a) => a[0] ?? null));
  }

  /** Base URL used to build wadors image ids; path segments are validated UIDs only. */
  frameUrl(studyUid: string, seriesUid: string, sopUid: string, frame = 1): string {
    if (!isValidUid(studyUid) || !isValidUid(seriesUid) || !isValidUid(sopUid)) throw new Error('Invalid DICOM UID');
    return `${location.origin}${this.base}/studies/${studyUid}/series/${seriesUid}/instances/${sopUid}/frames/${frame}`;
  }
}
