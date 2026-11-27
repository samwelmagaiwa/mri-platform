import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Observable } from 'rxjs';
import { StudyService } from './study.service';
import { DownloadTicket } from '../models/study.model';

/** Roles that may take identifiable DICOM images off the platform (API: StudyDownloadController). */
export const DICOM_DOWNLOAD_ROLES = ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN'];

/**
 * Report PDF download / print and study DICOM download, shared by the worklist,
 * report editor and study details pages so they behave the same way.
 */
@Injectable({ providedIn: 'root' })
export class ReportOutputService {
  private readonly studies = inject(StudyService);
  private readonly snackBar = inject(MatSnackBar);

  /** Saves the signed report as report-<study>.pdf. */
  downloadPdf(studyId: string, fileLabel?: string): void {
    this.studies.downloadReportPdf(studyId).subscribe({
      next: (blob) => saveBlob(blob, `report-${fileLabel || studyId}.pdf`),
      error: (e: HttpErrorResponse) => this.fail(e, 'Report PDF is not available'),
    });
  }

  /**
   * Opens the signed report in a new tab with the browser's PDF viewer, ready to print.
   * The tab is opened synchronously in the click handler so pop-up blockers allow it.
   */
  printPdf(studyId: string): void {
    const tab = window.open('', '_blank');
    if (tab) {
      tab.document.title = 'Preparing report…';
      tab.document.body.textContent = 'Preparing report for printing…';
    }
    this.studies.downloadReportPdf(studyId, true).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        if (tab) {
          tab.location.href = url;
        } else {
          window.location.href = url;   // pop-ups blocked: show it here instead
        }
        // The viewer tab keeps its own reference; release ours after it has loaded.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: (e: HttpErrorResponse) => {
        tab?.close();
        this.fail(e, 'Report PDF is not available');
      },
    });
  }

  /** Streams the study's original images as a ZIP via a one-time link (browser download manager). */
  downloadStudy(studyId: string, format: 'ARCHIVE' | 'DICOMDIR'): void {
    this.followTicket(this.studies.studyDownloadTicket(studyId, format),
      format === 'DICOMDIR' ? 'Preparing USB/CD download (ZIP)…' : 'Preparing DICOM download…');
  }

  /** Starts a download from a ticket endpoint; large files never pass through browser memory. */
  followTicket(ticket$: Observable<DownloadTicket>, message: string): void {
    this.snackBar.open(message, undefined, { duration: 4000 });
    ticket$.subscribe({
      next: (t) => {
        const a = document.createElement('a');
        a.href = t.url;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
      },
      error: (e: HttpErrorResponse) => this.fail(e, 'Download could not be started'),
    });
  }

  private fail(e: HttpErrorResponse, fallback: string): void {
    const reason = typeof e.error === 'object' && e.error ? (e.error.message || e.error.detail) : null;
    this.snackBar.open(reason || fallback, 'Dismiss', { duration: 5000 });
  }
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
