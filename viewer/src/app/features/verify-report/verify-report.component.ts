import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';

interface ReportVerification {
  status: 'VALID' | 'CODE_MISMATCH' | 'NOT_SIGNED' | 'NOT_FOUND';
  institution: string | null;
  patientInitials: string | null;
  modality: string | null;
  studyDescription: string | null;
  studyDate: string | null;
  signedBy: string | null;
  signedAt: string | null;
  addendaCount: number;
  lastAddendumAt: string | null;
}

/**
 * Public page opened by scanning the QR code on a printed report (no login).
 * Shows whether the report is authentic; details only when the printed code matches.
 */
@Component({
    selector: 'app-verify-report',
    imports: [CommonModule, FormsModule, MatIconModule, MatButtonModule, MatFormFieldModule,
        MatInputModule, MatProgressBarModule],
    templateUrl: './verify-report.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './verify-report.component.scss'
})
export class VerifyReportComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);

  readonly reportId = signal('');
  readonly result = signal<ReportVerification | null>(null);
  readonly loading = signal(false);
  readonly error = signal(false);
  code = '';

  ngOnInit(): void {
    this.reportId.set(this.route.snapshot.paramMap.get('reportId') ?? '');
    this.code = this.route.snapshot.queryParamMap.get('code') ?? '';
    if (this.code) {
      this.verify();
    }
  }

  verify(): void {
    if (!this.code.trim()) return;
    this.loading.set(true);
    this.error.set(false);
    this.http.get<ReportVerification>(
      `/api/v1/public/reports/${encodeURIComponent(this.reportId())}/verification`,
      { params: { code: this.code.trim() } },
    ).subscribe({
      next: (r) => { this.result.set(r); this.loading.set(false); },
      error: () => { this.error.set(true); this.loading.set(false); },
    });
  }
}
