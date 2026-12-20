import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { MonoTypeOperatorFunction, firstValueFrom, retry, timer } from 'rxjs';
import { Tag, isValidUid, num, str } from '../core/dicom-json';
import { DicomWebService } from '../core/dicomweb.service';
import { buildStowRequest, parseMultipart, stowSucceeded } from '../core/stow';
import { DocKind, MAX_DOC_BYTES, seriesDescription } from './reading-docs';

/** One stored document: where it lives and which write it is (higher `version` = newer). */
export interface StoredDocument {
  seriesUid: string;
  sopUid: string;
  version: number;
}

/**
 * Reads are retried twice (0.4 s, 0.8 s) when the server could not be reached or answered 5xx: Orthanc sometimes
 * drops a connection while it is busy streaming the exam's frames, which is exactly when the viewer opens.
 * Writes are not retried here: a failed save is reported, and the user decides.
 */
function retryTransient<T>(): MonoTypeOperatorFunction<T> {
  return retry({
    count: 2,
    delay: (err, attempt) => (err instanceof HttpErrorResponse && (err.status === 0 || err.status >= 500) ? timer(400 * attempt) : Promise.reject(err)),
  });
}

/**
 * Stores and fetches the viewer's own documents (annotations as SR, key images as KO) through the
 * platform's DICOMweb proxy. DICOM objects are immutable and the proxy offers no DELETE, so every
 * save adds a new instance to the user's series and the newest one is what is loaded; older ones
 * remain as an audit trail on the server.
 *
 * Nothing here decides who may write: the API checks the caller's role on STOW-RS.
 */
@Injectable({ providedIn: 'root' })
export class ReadingStore {
  private readonly http = inject(HttpClient);
  private readonly dicomweb = inject(DicomWebService);

  /** The newest document of `kind` this user stored for the study, or null. */
  async latest(studyUid: string, kind: DocKind, username: string): Promise<{ doc: StoredDocument; bytes: Uint8Array } | null> {
    if (!isValidUid(studyUid)) return null;
    const mine = await this.userSeries(studyUid, kind, username);
    let best: StoredDocument | null = null;
    for (const seriesUid of mine) {
      const meta = await firstValueFrom(this.dicomweb.getSeriesMetadata(studyUid, seriesUid).pipe(retryTransient()));
      for (const inst of meta) {
        const sopUid = str(inst, Tag.SopInstanceUid);
        const version = num(inst, Tag.InstanceNumber) ?? 0;
        if (isValidUid(sopUid) && (!best || version > best.version)) best = { seriesUid, sopUid, version };
      }
    }
    if (!best) return null;
    const bytes = await this.fetchInstance(studyUid, best.seriesUid, best.sopUid);
    return { doc: best, bytes };
  }

  /**
   * Series UID this user's documents of `kind` go into: the existing series when there is one, so a
   * study does not collect a series per save.
   */
  async seriesFor(studyUid: string, kind: DocKind, username: string, newUid: () => string): Promise<string> {
    const mine = await this.userSeries(studyUid, kind, username);
    return mine[0] ?? newUid();
  }

  /** Sends one DICOM Part 10 instance with STOW-RS; throws unless the server reports it stored. */
  async store(studyUid: string, bytes: Uint8Array): Promise<void> {
    if (!isValidUid(studyUid)) throw new Error('Invalid study UID.');
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_DOC_BYTES) throw new Error('The document has an invalid size.');
    const req = buildStowRequest([bytes]);
    // HttpClient JSON-encodes typed arrays, so hand it the raw bytes as an ArrayBuffer.
    const raw = req.body.buffer.slice(req.body.byteOffset, req.body.byteOffset + req.body.byteLength) as ArrayBuffer;
    const res = await firstValueFrom(this.http.post(`${this.dicomweb.base}/studies/${studyUid}`, raw, {
      headers: new HttpHeaders({ 'Content-Type': req.contentType, Accept: 'application/dicom+json' }),
      responseType: 'json',
    }));
    if (!stowSucceeded(res)) throw new Error('The server did not accept the document.');
  }

  private async userSeries(studyUid: string, kind: DocKind, username: string): Promise<string[]> {
    const want = seriesDescription(kind, username);
    const modality = kind === 'sr' ? 'SR' : 'KO';
    const all = await firstValueFrom(this.dicomweb.listSeries(studyUid).pipe(retryTransient()));
    return all.filter((s) => s.modality === modality && s.description === want).map((s) => s.seriesUid);
  }

  private async fetchInstance(studyUid: string, seriesUid: string, sopUid: string): Promise<Uint8Array> {
    const res = await firstValueFrom(this.http.get(`${this.dicomweb.base}/studies/${studyUid}/series/${seriesUid}/instances/${sopUid}`, {
      headers: new HttpHeaders({ Accept: 'multipart/related; type="application/dicom"' }),
      responseType: 'arraybuffer',
      observe: 'response',
    }).pipe(retryTransient()));
    const body = res.body;
    if (!body || body.byteLength > MAX_DOC_BYTES * 2) throw new Error('The stored document is missing or too large.');
    const parts = parseMultipart(new Uint8Array(body), res.headers.get('Content-Type'), MAX_DOC_BYTES);
    if (parts.length !== 1) throw new Error('The server returned an unexpected number of documents.');
    return parts[0];
  }
}
