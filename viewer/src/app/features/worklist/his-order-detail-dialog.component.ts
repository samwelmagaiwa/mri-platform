import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Clipboard } from '@angular/cdk/clipboard';
import { HisWorklistItem } from '../../core/models/study.model';

@Component({
    selector: 'app-his-order-detail-dialog',
    imports: [CommonModule, MatDialogModule, MatIconModule, MatButtonModule,
        MatToolbarModule, MatTooltipModule],
    template: `
<div class="hod-root">

  <!-- ══ Banner ═══════════════════════════════════════════════════════════════ -->
  <header class="hod-banner">
    <div class="hod-avatar">{{ initials }}</div>

    <div class="hod-identity">
      <span class="hod-eyebrow">HIS Radiology Order</span>
      <span class="hod-name">{{ item.patientName || '—' }}</span>
      <div class="hod-chips">
        <span class="hod-chip"><mat-icon>badge</mat-icon>{{ item.medicalRecordNumber || '—' }}</span>
        @if (item.registrationNumber) {
          <span class="hod-chip"><mat-icon>confirmation_number</mat-icon>{{ item.registrationNumber }}</span>
        }
        <span class="hod-chip"><mat-icon>event</mat-icon>{{ formatDate(item.orderDate) }}</span>
        <span class="hod-chip hod-chip--modality">{{ item.modality || '—' }}</span>
      </div>
    </div>

    <div class="hod-banner-actions">
      <span class="hod-status-wrap">
        <span class="hod-status-pill" [ngClass]="statusClass">{{ item.orderStatusLabel }}</span>
      </span>
      <button mat-icon-button class="hod-close-btn" [mat-dialog-close]="null" aria-label="Close">
        <mat-icon>close</mat-icon>
      </button>
    </div>
  </header>

  <!-- ══ KPI tiles ══════════════════════════════════════════════════════════ -->
  <section class="hod-tiles">
    <div class="hod-tile hod-tile--indigo">
      <mat-icon>tag</mat-icon>
      <div>
        <span class="hod-tile__value mono">{{ item.orderNumber }}</span>
        <span class="hod-tile__label">Order Number</span>
      </div>
    </div>
    <div class="hod-tile hod-tile--blue">
      <mat-icon>calendar_today</mat-icon>
      <div>
        <span class="hod-tile__value">{{ formatDate(item.orderDate) }}</span>
        <span class="hod-tile__label">{{ item.orderTime ? item.orderTime.slice(0,5) : '' }} Order Date</span>
      </div>
    </div>
    <div class="hod-tile hod-tile--teal">
      <mat-icon>medical_information</mat-icon>
      <div>
        <span class="hod-tile__value">{{ item.modality || '—' }}</span>
        <span class="hod-tile__label">Modality</span>
      </div>
    </div>
    <div class="hod-tile" [ngClass]="tilePriorityClass">
      <mat-icon>{{ statusIcon }}</mat-icon>
      <div>
        <span class="hod-tile__value">{{ item.orderStatusLabel }}</span>
        <span class="hod-tile__label">Status</span>
      </div>
    </div>
  </section>

  <!-- ══ Info cards ═════════════════════════════════════════════════════════ -->
  <section class="hod-grid">

    <!-- Patient Demographics -->
    <article class="hod-card mat-elevation-z2">
      <mat-toolbar class="hod-card__head">
        <mat-icon>person</mat-icon>
        <h2>Patient Demographics</h2>
      </mat-toolbar>
      <dl class="hod-rows">
        <div class="hod-row">
          <dt>Full name</dt>
          <dd>{{ item.patientName || '—' }}
            <button mat-icon-button class="copy-btn" (click)="copy(item.patientName)"
                    matTooltip="Copy name"><mat-icon>content_copy</mat-icon></button>
          </dd>
        </div>
        <div class="hod-row">
          <dt>Medical Record No.</dt>
          <dd class="mono">{{ item.medicalRecordNumber || '—' }}
            <button mat-icon-button class="copy-btn" (click)="copy(item.medicalRecordNumber)"
                    matTooltip="Copy MRN"><mat-icon>content_copy</mat-icon></button>
          </dd>
        </div>
        @if (item.registrationNumber) {
          <div class="hod-row">
            <dt>Registration No.</dt>
            <dd class="mono">{{ item.registrationNumber }}
              <button mat-icon-button class="copy-btn" (click)="copy(item.registrationNumber)"
                      matTooltip="Copy Reg No."><mat-icon>content_copy</mat-icon></button>
            </dd>
          </div>
        }
        <div class="hod-row">
          <dt>Age</dt>
          <dd>{{ item.ageDisplay || '—' }}</dd>
        </div>
        <div class="hod-row">
          <dt>Sex</dt>
          <dd>{{ sexLabel }}</dd>
        </div>
      </dl>
    </article>

    <!-- Order Information -->
    <article class="hod-card mat-elevation-z2">
      <mat-toolbar class="hod-card__head">
        <mat-icon>article</mat-icon>
        <h2>Order Information</h2>
      </mat-toolbar>
      <dl class="hod-rows">
        <div class="hod-row">
          <dt>Order Number</dt>
          <dd class="mono">{{ item.orderNumber }}
            <button mat-icon-button class="copy-btn" (click)="copy(item.orderNumber)"
                    matTooltip="Copy order number"><mat-icon>content_copy</mat-icon></button>
          </dd>
        </div>
        <div class="hod-row">
          <dt>Order Date</dt>
          <dd>{{ formatDate(item.orderDate) }}
            @if (item.orderTime) { <span class="muted"> at {{ item.orderTime.slice(0,5) }}</span> }
          </dd>
        </div>
        <div class="hod-row">
          <dt>Service / Procedure</dt>
          <dd>{{ item.serviceName || '—' }}</dd>
        </div>
        <div class="hod-row">
          <dt>Test Code</dt>
          <dd class="mono">{{ item.testCode || '—' }}</dd>
        </div>
        <div class="hod-row">
          <dt>Service Code</dt>
          <dd class="mono">{{ item.serviceCode || '—' }}</dd>
        </div>
        <div class="hod-row">
          <dt>Order Type</dt>
          <dd>{{ orderTypeLabel }}</dd>
        </div>
        <div class="hod-row">
          <dt>Sequence Priority</dt>
          <dd>{{ item.saved ? '—' : item.sequenceNumber }}</dd>
        </div>
        <div class="hod-row">
          <dt>Status</dt>
          <dd>
            <span class="hod-status-pill" [ngClass]="statusClass">{{ item.orderStatusLabel }}</span>
          </dd>
        </div>
      </dl>
    </article>

    <!-- Hospital / Department -->
    <article class="hod-card mat-elevation-z2">
      <mat-toolbar class="hod-card__head">
        <mat-icon>local_hospital</mat-icon>
        <h2>Hospital &amp; Department</h2>
      </mat-toolbar>
      <dl class="hod-rows">
        <div class="hod-row">
          <dt>Department</dt>
          <dd>{{ item.department || '—' }}</dd>
        </div>
        <div class="hod-row">
          <dt>Modality</dt>
          <dd>
            <span class="hod-modality-pill">{{ item.modality || '—' }}</span>
          </dd>
        </div>
        <div class="hod-row">
          <dt>Institution</dt>
          <dd>Muhimbili National Hospital – Mloganzila</dd>
        </div>
      </dl>
    </article>

  </section>
</div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
.hod-root { padding: 0; }

/* ── Banner ──────────────────────────────────────────────────────────────── */
.hod-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 16px;
  padding: 20px 24px;
  color: #fff !important;
  background: linear-gradient(120deg, #3f51b5 0%, #283593 60%, #1a237e 100%) !important;
  position: relative;
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    width: 240px; height: 240px;
    right: -60px; top: -120px;
    border-radius: 50%;
    background: rgba(255,255,255,.07);
    pointer-events: none;
  }
  > * { position: relative; }
}

.hod-avatar {
  flex: none;
  width: 52px; height: 52px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  font-size: 1.1rem;
  font-weight: 700;
  color: #283593;
  background: #fff;
  box-shadow: 0 0 0 4px rgba(255,255,255,.22);
}

.hod-identity {
  flex: 1 1 220px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.hod-eyebrow {
  font-size: .7rem;
  letter-spacing: .6px;
  text-transform: uppercase;
  opacity: .8;
}

.hod-name {
  font-size: 1.3rem;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hod-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }

.hod-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px 2px 7px;
  border-radius: 14px;
  font-size: .76rem;
  background: rgba(255,255,255,.18);
  mat-icon { font-size: 14px; width: 14px; height: 14px; opacity: .85; }
}

.hod-chip--modality { padding: 2px 11px; font-weight: 700; color: #283593; background: #fff; }

.hod-banner-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}

.hod-close-btn { color: rgba(255,255,255,.85) !important; }

/* ── Status pill ──────────────────────────────────────────────────────────── */
.hod-status-wrap {
  display: inline-flex;
  padding: 2px;
  border-radius: 14px;
  background: #fff;
}

.hod-status-pill {
  display: inline-block;
  padding: 3px 12px;
  border-radius: 12px;
  font-size: .75rem;
  font-weight: 700;
  letter-spacing: .04em;
  text-transform: uppercase;

  &.pill-pending   { background: #fff3e0; color: #e65100; }
  &.pill-accepted  { background: #e3f2fd; color: #0277bd; }
  &.pill-reported  { background: #e8f5e9; color: #2e7d32; }
  &.pill-verified  { background: #ede7f6; color: #4527a0; }
  &.pill-cancelled { background: #f5f5f5; color: #9e9e9e; font-style: italic; text-decoration: line-through; }
}

/* ── KPI tiles ──────────────────────────────────────────────────────────── */
.hod-tiles {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
}

.hod-tile {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 18px 20px;
  color: #fff;

  mat-icon { font-size: 28px; width: 28px; height: 28px; opacity: .9; flex: none; }
}

.hod-tile__value { display: block; font-size: 1.1rem; font-weight: 600; line-height: 1.1; }
.hod-tile__label { display: block; font-size: .72rem; opacity: .85; margin-top: 3px; text-transform: uppercase; letter-spacing: .4px; }

.hod-tile--indigo { background: #3f51b5; }
.hod-tile--blue   { background: #327ebd; }
.hod-tile--teal   { background: #00897b; }
.hod-tile--green  { background: #388e3c; }
.hod-tile--orange { background: #f57c00; }
.hod-tile--grey   { background: #78849e; }

/* ── Info cards grid ─────────────────────────────────────────────────────── */
.hod-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  padding: 16px;

  @media (max-width: 860px) { grid-template-columns: 1fr; }
}

.hod-card {
  border-radius: 4px;
  overflow: hidden;
  background: #fff;
}

.hod-card__head {
  min-height: 46px;
  gap: 10px;
  font-size: .95rem;
  font-weight: 500;
  color: #fff !important;
  background: #327ebd !important;

  h2 { font-size: inherit; font-weight: inherit; margin: 0; }
  mat-icon { font-size: 20px; width: 20px; height: 20px; opacity: .9; }
}

/* ── Info rows (definition list) ─────────────────────────────────────────── */
.hod-rows {
  margin: 0;
  padding: 0 4px;
}

.hod-row {
  display: grid;
  grid-template-columns: 150px 1fr;
  align-items: start;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid #e3e6f0;
  font-size: .88rem;

  &:last-child { border-bottom: none; }

  dt {
    color: #78849e;
    font-weight: 500;
    font-size: .82rem;
    padding-top: 2px;
  }

  dd {
    margin: 0;
    color: #263238;
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    word-break: break-all;
  }
}

.mono { font-family: 'Roboto Mono', ui-monospace, monospace; font-size: .84rem; }
.muted { color: rgba(0,0,0,.54); }

.copy-btn {
  width: 24px !important; height: 24px !important;
  line-height: 24px !important;
  color: #78849e !important;
  flex: none;
  mat-icon { font-size: 15px !important; width: 15px !important; height: 15px !important; }
  &:hover { color: #3f51b5 !important; }
}

.hod-modality-pill {
  display: inline-block;
  padding: 2px 12px;
  border-radius: 12px;
  font-weight: 700;
  font-size: .82rem;
  color: #0277bd;
  background: #e3f2fd;
}
  `]
})
export class HisOrderDetailDialogComponent {
  readonly item: HisWorklistItem = inject(MAT_DIALOG_DATA);
  private readonly snackBar = inject(MatSnackBar);
  // CDK Clipboard also works over plain HTTP (navigator.clipboard needs HTTPS or localhost).
  private readonly clipboard = inject(Clipboard);
  readonly dialogRef = inject(MatDialogRef<HisOrderDetailDialogComponent>);

  get initials(): string {
    const parts = (this.item.patientName || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }

  get sexLabel(): string {
    const s = (this.item.sex || '').toUpperCase();
    if (s === 'M') return 'Male';
    if (s === 'F') return 'Female';
    return s || '—';
  }

  get orderTypeLabel(): string {
    return this.item.orderType === 'R' ? 'Radiology (R)'
         : this.item.orderType === 'L' ? 'Laboratory (L)'
         : this.item.orderType || '—';
  }

  get statusClass(): string {
    switch (this.item.orderStatus) {
      case 'P': return 'pill-pending';
      case 'A': return 'pill-accepted';
      case 'R': return 'pill-reported';
      case 'V': return 'pill-verified';
      case 'C': return 'pill-cancelled';
      default:  return '';
    }
  }

  get tilePriorityClass(): string {
    switch (this.item.orderStatus) {
      case 'P': return 'hod-tile--orange';
      case 'A': return 'hod-tile--blue';
      case 'R': return 'hod-tile--green';
      case 'V': return 'hod-tile--teal';
      case 'C': return 'hod-tile--grey';
      default:  return 'hod-tile--grey';
    }
  }

  get statusIcon(): string {
    switch (this.item.orderStatus) {
      case 'P': return 'pending_actions';
      case 'A': return 'assignment_turned_in';
      case 'R': return 'task_alt';
      case 'V': return 'verified';
      case 'C': return 'cancel';
      default:  return 'help_outline';
    }
  }

  formatDate(d: string | null): string {
    if (!d) return '—';
    try {
      return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch { return d; }
  }

  copy(text: string): void {
    this.snackBar.open(this.clipboard.copy(text) ? `Copied: ${text}` : 'Copy not available', undefined,
      { duration: 1800 });
  }
}
