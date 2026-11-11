import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpEventType, HttpRequest, HttpErrorResponse } from '@angular/common/http';
import { timeout, catchError } from 'rxjs/operators';
import { throwError, TimeoutError } from 'rxjs';
import {
  NbCardModule,
  NbButtonModule,
  NbIconModule,
  NbProgressBarModule,
  NbAlertModule,
  NbSpinnerModule,
} from '@nebular/theme';

interface UploadResult {
  uploaded: number;
  duplicates: number;
  invalid: number;
  errors: string[];
}

type UploadState = 'idle' | 'uploading' | 'done' | 'error';

@Component({
  selector: 'app-upload',
  standalone: true,
  imports: [
    CommonModule,
    NbCardModule,
    NbButtonModule,
    NbIconModule,
    NbProgressBarModule,
    NbAlertModule,
    NbSpinnerModule,
  ],
  templateUrl: './upload.component.html',
  styleUrl: './upload.component.scss',
})
export class UploadComponent {
  private readonly http = inject(HttpClient);

  readonly state = signal<UploadState>('idle');
  readonly progress = signal<number>(0);
  readonly result = signal<UploadResult | null>(null);
  readonly errorMessage = signal<string>('');
  readonly dragOver = signal<boolean>(false);

  selectedFile: File | null = null;

  get acceptTypes(): string {
    return '.dcm,.dicom,.ima,.zip';
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) {
      this.prepareFile(input.files[0]);
    }
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) this.prepareFile(file);
  }

  private prepareFile(file: File): void {
    this.selectedFile = file;
    this.state.set('idle');
    this.result.set(null);
    this.errorMessage.set('');
    this.progress.set(0);
  }

  upload(): void {
    if (!this.selectedFile) return;

    const formData = new FormData();
    formData.append('file', this.selectedFile);

    this.state.set('uploading');
    this.progress.set(0);

    const req = new HttpRequest('POST', '/api/v1/upload', formData, {
      reportProgress: true,
    });

    // 10-minute timeout — large DICOM ZIP archives can take several minutes
    // to upload over hospital Wi-Fi; the proxy is configured to match.
    const TEN_MINUTES_MS = 600_000;

    this.http.request(req).pipe(
      timeout(TEN_MINUTES_MS),
      catchError((err: unknown) => {
        if (err instanceof TimeoutError) {
          return throwError(() => ({ status: 0, error: { message: 'Upload timed out after 10 minutes. Try a smaller file or check your connection.' } }));
        }
        return throwError(() => err);
      }),
    ).subscribe({
      next: (event) => {
        if (event.type === HttpEventType.UploadProgress && event.total) {
          this.progress.set(Math.round((event.loaded / event.total) * 100));
        } else if (event.type === HttpEventType.Response) {
          const body = event.body as UploadResult;
          this.result.set(body);
          this.state.set('done');
        }
      },
      error: (err) => {
        this.errorMessage.set(this.resolveUploadError(err));
        this.state.set('error');
      },
    });
  }

  private resolveUploadError(err: { status: number; error?: { message?: string } }): string {
    switch (err.status) {
      case 400:
        return 'Unsupported file type. Please upload a DICOM file (.dcm, .dicom, .ima) or a ZIP archive containing DICOM files.';
      case 403:
        return 'You do not have permission to upload files. Only Technicians and Administrators can upload DICOM images. Contact your system administrator.';
      case 413:
        return 'The file is too large to upload. Please reduce the file size or split the archive into smaller batches.';
      case 0:
        // "socket hang up" — proxy dropped the connection; show a specific message
        // that distinguishes a timeout from a network drop.
        return err.error?.message
          ?? 'Connection lost during upload. The server closed the connection — this usually means the file exceeded the size limit or the upload timed out. Try a smaller file (under 2 GB) or check your network.';
      case 503:
        return 'The PACS system (Orthanc) is currently unavailable. Please try again in a few minutes or contact technical support.';
      case 500:
        return 'A server error occurred while processing the upload. Please try again or contact technical support if the problem persists.';
      default:
        return err.error?.message ?? 'Upload failed. Please try again.';
    }
  }

  reset(): void {
    this.selectedFile = null;
    this.state.set('idle');
    this.result.set(null);
    this.errorMessage.set('');
    this.progress.set(0);
  }
}
