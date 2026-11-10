import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpEventType, HttpRequest } from '@angular/common/http';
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

    this.http.request(req).subscribe({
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
        this.errorMessage.set(
          err.status === 403
            ? 'You do not have permission to upload files.'
            : err.error?.message ?? 'Upload failed. Please try again.',
        );
        this.state.set('error');
      },
    });
  }

  reset(): void {
    this.selectedFile = null;
    this.state.set('idle');
    this.result.set(null);
    this.errorMessage.set('');
    this.progress.set(0);
  }
}
