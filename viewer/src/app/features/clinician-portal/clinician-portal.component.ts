import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { MatChipsModule } from '@angular/material/chips';
import { MatDividerModule } from '@angular/material/divider';

interface PatientAccess { id: string; patientId: string; grantedAt: string; }
interface StudySummary {
  id: string; patientName: string; patientId: string;
  studyDate: string; modality: string; description: string; status: string;
}

@Component({
  selector: 'app-clinician-portal',
  standalone: true,
  imports: [
    CommonModule, MatCardModule, MatIconModule, MatButtonModule,
    MatProgressSpinnerModule, MatTableModule, MatChipsModule, MatDividerModule,
  ],
  template: `
<div class="portal-wrap">
  <div class="portal-header">
    <mat-icon>person</mat-icon>
    <h1>My Patients</h1>
  </div>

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
              <mat-chip [class]="'status-' + s.status.toLowerCase()">{{ s.status }}</mat-chip>
            </td>
          </ng-container>
          <ng-container matColumnDef="actions">
            <th mat-header-cell *matHeaderCellDef></th>
            <td mat-cell *matCellDef="let s">
              @if (s.status === 'REPORTED') {
                <button mat-stroked-button (click)="viewReport(s.id)">
                  <mat-icon>description</mat-icon> Report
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
  `,
  styles: [`
    .portal-wrap { padding: 24px; max-width: 960px; margin: 0 auto; }
    .portal-header { display: flex; align-items: center; gap: 12px; margin-bottom: 24px; }
    .portal-header h1 { margin: 0; font-size: 1.5rem; }
    .center { display: flex; justify-content: center; padding: 32px; }
    .patient-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; margin-bottom: 24px; }
    .patient-card { cursor: pointer; transition: box-shadow .15s; }
    .patient-card:hover, .patient-card.selected { box-shadow: 0 0 0 2px var(--mdc-theme-primary, #3f51b5); }
    .patient-card mat-card-content { display: flex; flex-direction: column; gap: 4px; }
    .patient-id { font-weight: 600; }
    .granted-date { font-size: .75rem; color: #888; }
    .studies-table { width: 100%; margin-top: 16px; }
    .empty-card mat-card-content { display: flex; align-items: center; gap: 12px; padding: 16px; }
    .no-studies { color: #888; padding: 16px 0; }
    h2 { margin: 24px 0 8px; }
  `],
})
export class ClinicianPortalComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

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

  viewReport(studyId: string): void {
    this.router.navigate(['/report', studyId]);
  }

  formatDate(d: string): string {
    if (!d) return '—';
    try { return new Date(d).toLocaleDateString(); } catch { return d; }
  }
}
