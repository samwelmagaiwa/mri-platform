import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

interface LinkView {
  severity: 'CRITICAL' | 'URGENT' | 'UNEXPECTED';
  finding: string;
  accessionNumber: string | null;
  patientId: string | null;
  patientName: string | null;
  flaggedAt: string;
  ackDueAt: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'CANCELLED';
  acknowledgedAt: string | null;
  acknowledgedByName: string | null;
}

/**
 * Public page opened from the emailed link (no login: the token in the link is the
 * authorisation). The clinician reads the finding and acknowledges it, closing the loop.
 */
@Component({
    selector: 'app-acknowledge-critical',
    imports: [DatePipe, FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule,
        MatProgressSpinnerModule],
    template: `
    <main class="page">
      <section class="card" aria-labelledby="t">
        <header>
          <div class="brand">MNH · Radiology</div>
          <h1 id="t">Critical imaging result</h1>
        </header>

        @if (loading()) {
          <div class="center"><mat-spinner diameter="32"></mat-spinner></div>
        } @else if (error()) {
          <div class="msg bad" role="alert"><mat-icon>link_off</mat-icon> {{ error() }}</div>
        } @else if (view()) {
          @let v = view()!;
          <div class="sev" [class]="'sev sev-' + v.severity.toLowerCase()">{{ v.severity }}</div>
          <p class="finding">{{ v.finding }}</p>
          <dl>
            <dt>Patient</dt><dd>{{ v.patientName || '—' }} ({{ v.patientId || '—' }})</dd>
            <dt>Accession</dt><dd>{{ v.accessionNumber || '—' }}</dd>
            <dt>Reported</dt><dd>{{ v.flaggedAt | date: 'd MMM y, HH:mm' }}</dd>
            <dt>Acknowledge by</dt><dd>{{ v.ackDueAt | date: 'd MMM y, HH:mm' }}</dd>
          </dl>

          @if (v.status === 'ACKNOWLEDGED') {
            <div class="msg good" role="status"><mat-icon>done_all</mat-icon>
              Acknowledged by {{ v.acknowledgedByName }} on {{ v.acknowledgedAt | date: 'd MMM y, HH:mm' }}. Thank you.</div>
          } @else if (v.status === 'CANCELLED') {
            <div class="msg" role="status"><mat-icon>info</mat-icon> The radiologist withdrew this result. No action needed.</div>
          } @else {
            <form (ngSubmit)="acknowledge()" class="ack">
              <mat-form-field appearance="outline">
                <mat-label>Your name</mat-label>
                <input matInput name="name" [(ngModel)]="name" required maxlength="255" autocomplete="name">
              </mat-form-field>
              <button mat-flat-button color="primary" type="submit" [disabled]="!name.trim() || saving()">
                @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>done_all</mat-icon> }
                I have read this result and will act on it
              </button>
            </form>
            <p class="small">If you are not the right clinician, call the radiology department immediately.</p>
          }
        }
      </section>
    </main>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .page { min-height: 100vh; display: flex; align-items: flex-start; justify-content: center; padding: 24px 16px;
      background: #f3f5f9; box-sizing: border-box; }
    .card { width: min(560px, 100%); background: #fff; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,.08); overflow: hidden; }
    header { background: #3f51b5; color: #fff; padding: 16px 20px;
      .brand { font-size: .75rem; opacity: .85; letter-spacing: .5px; } h1 { margin: 4px 0 0; font-size: 1.2rem; } }
    .center { display: flex; justify-content: center; padding: 32px; }
    .sev { display: inline-block; margin: 18px 20px 0; padding: 3px 10px; border-radius: 12px; font-weight: 700; font-size: .75rem;
      &.sev-critical { background: #ffebee; color: #c62828; } &.sev-urgent { background: #fff3e0; color: #e65100; }
      &.sev-unexpected { background: #e8eaf6; color: #3949ab; } }
    .finding { margin: 10px 20px; font-size: 1.1rem; font-weight: 600; color: #263238; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; margin: 12px 20px; font-size: .9rem;
      dt { color: #78909c; } dd { margin: 0; color: #263238; } }
    .ack { display: flex; flex-direction: column; gap: 4px; padding: 8px 20px 0; button { align-self: flex-start; } }
    .msg { display: flex; gap: 8px; align-items: flex-start; margin: 16px 20px; padding: 12px; border-radius: 6px; background: #eceff1;
      &.good { background: #e8f5e9; color: #1b5e20; } &.bad { background: #ffebee; color: #b71c1c; } }
    .small { color: #78909c; font-size: .8rem; padding: 0 20px 20px; margin: 8px 0 0; }
  `]
})
export class AcknowledgeCriticalComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly view = signal<LinkView | null>(null);
  name = '';
  private token = '';

  ngOnInit(): void {
    this.token = this.route.snapshot.queryParamMap.get('token') ?? '';
    if (!this.token) {
      this.error.set('This link is incomplete. Open it again from the email.');
      this.loading.set(false);
      return;
    }
    this.http.get<LinkView>('/api/v1/public/critical-results/acknowledge', { params: { token: this.token } })
      .subscribe({
        next: v => { this.view.set(v); this.loading.set(false); },
        error: err => {
          this.error.set(err.status === 410 ? 'This link has expired. Please contact the radiology department.'
            : 'This link is not valid. Please contact the radiology department.');
          this.loading.set(false);
        },
      });
  }

  acknowledge(): void {
    if (!this.name.trim()) return;
    this.saving.set(true);
    this.http.post<LinkView>('/api/v1/public/critical-results/acknowledge',
      { token: this.token, acknowledgedBy: this.name.trim() }).subscribe({
      next: v => { this.view.set(v); this.saving.set(false); },
      error: () => { this.error.set('Could not record your acknowledgement. Please call the radiology department.'); this.saving.set(false); },
    });
  }
}
