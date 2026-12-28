import { Component, inject, signal, OnInit, ChangeDetectionStrategy } from '@angular/core';

import { HttpClient } from '@angular/common/http';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { MatChipsModule } from '@angular/material/chips';
import { MatDividerModule } from '@angular/material/divider';
import { ReportOutputService } from '../../core/services/report-output.service';

interface PatientAccess { id: string; patientId: string; grantedAt: string; }
interface StudySummary {
  id: string; patientName: string; patientId: string;
  studyDate: string; modality: string; description: string; status: string;
}

@Component({
    selector: 'app-clinician-portal',
    imports: [
    MatCardModule,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatTableModule,
    MatChipsModule,
    MatDividerModule
],
    template: `
<div class="portal-wrap">
  <div class="portal-banner">
    <div class="portal-banner-inner">
      <div class="portal-icon-wrap"><mat-icon>people</mat-icon></div>
      <div>
        <h1 class="portal-title">My Patients</h1>
        <p class="portal-subtitle">View imaging studies for your authorized patients</p>
      </div>
    </div>
  </div>
  <div class="portal-body">
  @if (loading()) {
    <div class="center"><mat-spinner diameter="40"/></div>
  } @else if (patients().length === 0) {
    <mat-card class="empty-card">
      <mat-card-content>
        <mat-icon>info_outline</mat-icon>
        <p>You have no patient access grants yet. Contact your system administrator.</p>
      </mat-card-content>
    </mat-card>
  } @else {
    <div class="patient-grid">
      @for (p of patients(); track p.id) {
        <mat-card class="patient-card" (click)="selectPatient(p.patientId)"
                  [class.selected]="selectedPatient() === p.patientId">
          <mat-card-content>
            <mat-icon>person_outline</mat-icon>
            <span class="patient-id">{{ p.patientId }}</span>
            <span class="granted-date">Access since {{ formatDate(p.grantedAt) }}</span>
          </mat-card-content>
        </mat-card>
      }
    </div>

    @if (selectedPatient()) {
      <mat-divider/>
      <h2>Studies for patient {{ selectedPatient() }}</h2>
      @if (studiesLoading()) {
        <div class="center"><mat-spinner diameter="32"/></div>
      } @else if (studies().length === 0) {
        <p class="no-studies">No studies found for this patient.</p>
      } @else {
        <table mat-table [dataSource]="studies()" class="studies-table">
          <ng-container matColumnDef="studyDate">
            <th mat-header-cell *matHeaderCellDef>Date</th>
            <td mat-cell *matCellDef="let s">{{ formatDate(s.studyDate) }}</td>
          </ng-container>
          <ng-container matColumnDef="modality">
            <th mat-header-cell *matHeaderCellDef>Modality</th>
            <td mat-cell *matCellDef="let s">{{ s.modality }}</td>
          </ng-container>
          <ng-container matColumnDef="description">
            <th mat-header-cell *matHeaderCellDef>Description</th>
            <td mat-cell *matCellDef="let s">{{ s.description }}</td>
          </ng-container>
          <ng-container matColumnDef="status">
            <th mat-header-cell *matHeaderCellDef>Status</th>
            <td mat-cell *matCellDef="let s">
              <span [class]="'status-pill status-' + s.status.toLowerCase()">{{ s.status }}</span>
            </td>
          </ng-container>
          <ng-container matColumnDef="actions">
            <th mat-header-cell *matHeaderCellDef></th>
            <td mat-cell *matCellDef="let s">
              @if (s.status === 'REPORTED') {
                <button mat-stroked-button (click)="downloadReport(s.id)">
                  <mat-icon>picture_as_pdf</mat-icon> Report PDF
                </button>
              }
            </td>
          </ng-container>
          <tr mat-header-row *matHeaderRowDef="cols"></tr>
          <tr mat-row *matRowDef="let row; columns: cols;"></tr>
        </table>
      }
    }
  }
  </div>
</div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .portal-wrap { display: flex; flex-direction: column; min-height: 100%; }
    .portal-banner {
      background: linear-gradient(135deg, #00695c 0%, #00897b 100%);
      color: #fff; padding: 20px 28px; flex-shrink: 0;
    }
    .portal-banner-inner { display: flex; align-items: center; gap: 16px; max-width: 960px; }
    .portal-icon-wrap {
      display: grid; place-items: center; width: 48px; height: 48px;
      border-radius: 50%; background: rgba(255,255,255,.18); flex-shrink: 0;
    }
    .portal-icon-wrap mat-icon { font-size: 24px; width: 24px; height: 24px; }
    .portal-title { margin: 0; font-size: 1.35rem; font-weight: 600; }
    .portal-subtitle { margin: 3px 0 0; font-size: .78rem; opacity: .82; }
    .portal-body { padding: 24px; max-width: 960px; }
    .center { display: flex; justify-content: center; padding: 32px; }
    .patient-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; margin-bottom: 24px; }
    .patient-card { cursor: pointer; transition: box-shadow .2s, border .2s; border: 2px solid transparent; }
    .patient-card:hover { box-shadow: 0 4px 16px rgba(0,0,0,.12); }
    .patient-card.selected { border-color: #00897b; box-shadow: 0 4px 16px rgba(0,137,123,.2); }
    .patient-card mat-card-content { display: flex; flex-direction: column; gap: 4px; }
    .patient-id { font-weight: 600; font-size: 1rem; }
    .granted-date { font-size: .75rem; color: #888; }
    .studies-table { width: 100%; }
    .empty-card mat-card-content { display: flex; align-items: center; gap: 12px; padding: 16px; }
    .no-studies { color: #888; padding: 16px 0; }
    h2 { margin: 24px 0 12px; font-size: 1.1rem; font-weight: 500; }
    mat-divider { margin: 8px 0; }
    .status-pill {
      display: inline-block; padding: 2px 10px; border-radius: 12px;
      font-size: .72rem; font-weight: 600; letter-spacing: .05em; text-transform: uppercase;
    }
    .status-pending     { background: #fff3e0; color: #e65100; }
    .status-in_progress { background: #e3f2fd; color: #1565c0; }
    .status-reported    { background: #e8f5e9; color: #2e7d32; }
    .status-signed      { background: #e8f5e9; color: #1b5e20; }
    .status-failed      { background: #fce4ec; color: #c62828; }
  `]
})
export class ClinicianPortalComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly reportOutput = inject(ReportOutputService);

  readonly loading = signal(false);
  readonly studiesLoading = signal(false);
  readonly patients = signal<PatientAccess[]>([]);
  readonly studies = signal<StudySummary[]>([]);
  readonly selectedPatient = signal<string | null>(null);
  readonly cols = ['studyDate', 'modality', 'description', 'status', 'actions'];

  ngOnInit(): void {
    this.loading.set(true);
    this.http.get<PatientAccess[]>('/api/v1/clinician/patients').subscribe({
      next: (data) => { this.patients.set(data); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  selectPatient(patientId: string): void {
    this.selectedPatient.set(patientId);
    this.studiesLoading.set(true);
    this.http.get<{ content: StudySummary[] }>(`/api/v1/studies?patientId=${encodeURIComponent(patientId)}&size=50`).subscribe({
      next: (data) => { this.studies.set(data.content ?? []); this.studiesLoading.set(false); },
      error: () => this.studiesLoading.set(false),
    });
  }

  /** Doctors read the signed report as a PDF: the report editor admits its authors only. */
  downloadReport(studyId: string): void {
    this.reportOutput.downloadPdf(studyId);
  }

  formatDate(d: string): string {
    if (!d) return '—';
    try { return new Date(d).toLocaleDateString(); } catch { return d; }
  }
}
