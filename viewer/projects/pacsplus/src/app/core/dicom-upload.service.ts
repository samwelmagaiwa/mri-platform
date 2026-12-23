import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject, firstValueFrom } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import type { UploadPart, UploadResult } from './batch-import';

/** Sends DICOM files to the PACS (POST /api/v1/upload/batch: administrators and technicians only, checked by the server). */
@Injectable({ providedIn: 'root' })
export class DicomUploadService {
  private readonly http = inject(HttpClient);

  /** Rejects with an HTTP error, or with EmptyError when `signal` aborts before the answer comes. */
  upload(parts: UploadPart[], signal: AbortSignal): Promise<UploadResult> {
    const form = new FormData();
    for (const p of parts) form.append('files', new Blob([p.bytes], { type: 'application/dicom' }), p.name);
    const stop = new Subject<void>();
    const onAbort = (): void => stop.next();
    signal.addEventListener('abort', onAbort, { once: true });
    return firstValueFrom(this.http.post<UploadResult>('/api/v1/upload/batch', form).pipe(takeUntil(stop)))
      .finally(() => signal.removeEventListener('abort', onAbort));
  }
}
