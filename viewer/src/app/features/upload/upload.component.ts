import { Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpEventType, HttpRequest, HttpErrorResponse } from '@angular/common/http';
import { timeout, catchError } from 'rxjs/operators';
import { throwError, TimeoutError } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';

interface UploadResult {
  uploaded: number;
  duplicates: number;
  invalid: number;
  errors: string[];
}

type UploadState = 'idle' | 'uploading' | 'done' | 'error';
type UploadMode = 'file' | 'folder';

@Component({
    selector: 'app-upload',
    imports: [
        CommonModule,
        MatButtonModule,
        MatIconModule,
        MatProgressBarModule,
        MatProgressSpinnerModule,
        MatToolbarModule,
        MatButtonToggleModule,
        MatTooltipModule,
    ],
    templateUrl: './upload.component.html',
    styleUrl: './upload.component.scss'
})
export class UploadComponent {
  private readonly http = inject(HttpClient);

  @ViewChild('fileInput') private fileInputRef!: ElementRef<HTMLInputElement>;
  @ViewChild('folderInput') private folderInputRef!: ElementRef<HTMLInputElement>;

  readonly state = signal<UploadState>('idle');
  readonly progress = signal<number>(0);
  readonly result = signal<UploadResult | null>(null);
  readonly errorMessage = signal<string>('');
  readonly dragOver = signal<boolean>(false);
  readonly uploadMode = signal<UploadMode>('file');

  // Single-file mode
  selectedFile: File | null = null;

  // Folder / batch mode
  selectedFiles: File[] = [];
  folderName = '';

  get hasSelection(): boolean {
    return this.uploadMode() === 'file'
      ? !!this.selectedFile
      : this.selectedFiles.length > 0;
  }

  get totalSizeMb(): string {
    const bytes = this.selectedFiles.reduce((acc, f) => acc + f.size, 0);
    return (bytes / 1024 / 1024).toFixed(2);
  }

  /** Human-readable size for the file preview table. */
  formatSize(bytes: number): string {
    if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  get acceptTypes(): string {
    return '.dcm,.dicom,.ima,.zip';
  }

  // ── Mode switch ──────────────────────────────────────────────────────────

  setMode(mode: UploadMode): void {
    if (this.state() === 'uploading') return;
    this.uploadMode.set(mode);
    this.reset();
  }

  // ── File mode ────────────────────────────────────────────────────────────

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) {
      this.prepareFile(input.files[0]);
    }
  }

  private prepareFile(file: File): void {
    this.selectedFile = file;
    this.state.set('idle');
    this.result.set(null);
    this.errorMessage.set('');
    this.progress.set(0);
  }

  // ── Folder mode ──────────────────────────────────────────────────────────

  onFolderSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) {
      this.prepareFolderFiles(Array.from(input.files));
    }
  }

  private prepareFolderFiles(files: File[]): void {
    // Collect only DICOM-like files; skip thumbnails etc.
    const dicomFiles = files.filter(f => isDicomFilename(f.name) || looksLikeDicom(f));
    this.selectedFiles = dicomFiles.length > 0 ? dicomFiles : files;

    // Derive folder name from webkitRelativePath
    const firstPath = (files[0] as unknown as { webkitRelativePath?: string }).webkitRelativePath ?? '';
    this.folderName = firstPath ? firstPath.split('/')[0] : 'Selected folder';

    this.state.set('idle');
    this.result.set(null);
    this.errorMessage.set('');
    this.progress.set(0);
  }

  // ── Drag & drop (both modes) ─────────────────────────────────────────────

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
  }

  async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(false);

    const items = event.dataTransfer?.items;
    if (!items?.length) return;

    // Check if any item is a directory
    const hasDir = Array.from(items).some(i => {
      const entry = i.webkitGetAsEntry?.();
      return entry?.isDirectory;
    });

    if (hasDir || this.uploadMode() === 'folder') {
      // Switch to folder mode and traverse
      this.uploadMode.set('folder');
      const allFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const entry = items[i].webkitGetAsEntry?.();
        if (!entry) continue;
        if (entry.isDirectory) {
          await traverseDir(entry as FileSystemDirectoryEntry, allFiles);
        } else if (entry.isFile) {
          const f = await fileFromEntry(entry as FileSystemFileEntry);
          allFiles.push(f);
        }
      }
      if (allFiles.length) {
        this.folderName = (items[0].webkitGetAsEntry()?.name) ?? 'Dropped folder';
        this.selectedFiles = allFiles;
        this.state.set('idle');
        this.result.set(null);
        this.errorMessage.set('');
        this.progress.set(0);
      }
    } else {
      // Single file drop
      const file = event.dataTransfer?.files?.[0];
      if (file) this.prepareFile(file);
    }
  }

  // ── Upload ───────────────────────────────────────────────────────────────

  upload(): void {
    if (this.uploadMode() === 'folder') {
      this.uploadBatch();
    } else {
      this.uploadSingle();
    }
  }

  private uploadSingle(): void {
    if (!this.selectedFile) return;

    const formData = new FormData();
    formData.append('file', this.selectedFile);

    this.startUpload('/api/v1/upload', formData);
  }

  private uploadBatch(): void {
    if (!this.selectedFiles.length) return;

    const formData = new FormData();
    for (const f of this.selectedFiles) {
      formData.append('files', f);
    }

    this.startUpload('/api/v1/upload/batch', formData);
  }

  private startUpload(url: string, formData: FormData): void {
    this.state.set('uploading');
    this.progress.set(0);

    const req = new HttpRequest('POST', url, formData, { reportProgress: true });

    // 10-minute timeout for large folder uploads over hospital Wi-Fi
    const TEN_MINUTES_MS = 600_000;

    this.http.request(req).pipe(
      timeout(TEN_MINUTES_MS),
      catchError((err: unknown) => {
        if (err instanceof TimeoutError) {
          return throwError(() => ({
            status: 0,
            error: { message: 'Upload timed out after 10 minutes. Try a smaller batch or check your connection.' },
          }));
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
        return 'Unsupported file type. Please upload a DICOM file (.dcm, .dicom, .ima), a ZIP archive, or a folder containing DICOM files.';
      case 403:
        return 'You do not have permission to upload files. Only Technicians and Administrators can upload DICOM images.';
      case 404:
        return 'Upload endpoint not found. Please ensure the backend service is running and up to date.';
      case 413:
        return 'The upload is too large. Please reduce the number of files or split into smaller batches.';
      case 0:
        return err.error?.message
          ?? 'Connection lost during upload. Try a smaller batch (under 2 GB) or check your network.';
      case 503:
        return 'The PACS system (Orthanc) is currently unavailable. Please try again in a few minutes.';
      case 500:
        return 'A server error occurred while processing the upload. Please try again or contact technical support.';
      default:
        return err.error?.message ?? 'Upload failed. Please try again.';
    }
  }

  reset(): void {
    this.selectedFile = null;
    this.selectedFiles = [];
    this.folderName = '';
    this.state.set('idle');
    this.result.set(null);
    this.errorMessage.set('');
    this.progress.set(0);

    // Clear native inputs so the same file/folder can be re-selected
    if (this.fileInputRef?.nativeElement) this.fileInputRef.nativeElement.value = '';
    if (this.folderInputRef?.nativeElement) this.folderInputRef.nativeElement.value = '';
  }
}

// ── Helpers (module-level, no access to component state) ──────────────────

function isDicomFilename(name: string): boolean {
  const lc = name.toLowerCase();
  return lc.endsWith('.dcm') || lc.endsWith('.dicom') || lc.endsWith('.ima')
    || lc.endsWith('.zip');
}

function looksLikeDicom(f: File): boolean {
  // Files with no extension (common in DICOM exports) are allowed through
  return !f.name.includes('.');
}

function fileFromEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function traverseDir(dir: FileSystemDirectoryEntry, out: File[]): Promise<void> {
  return new Promise<void>(resolve => {
    const reader = dir.createReader();
    const readChunk = (): void => {
      reader.readEntries(async entries => {
        if (!entries.length) { resolve(); return; }
        for (const entry of entries) {
          if (entry.isDirectory) {
            await traverseDir(entry as FileSystemDirectoryEntry, out);
          } else {
            try {
              const f = await fileFromEntry(entry as FileSystemFileEntry);
              out.push(f);
            } catch { /* skip unreadable entries */ }
          }
        }
        readChunk(); // readEntries returns at most 100 entries per call
      });
    };
    readChunk();
  });
}
