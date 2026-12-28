import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';

import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { NotificationPrefService } from '../../core/services/study.service';

interface NotifPrefs { emailOnReportSigned: boolean; emailOnStatArrived: boolean; }

@Component({
    selector: 'app-notification-prefs',
    imports: [
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatSlideToggleModule,
    MatProgressBarModule,
    MatToolbarModule
],
    template: `
    <div class="table-holder">
      <mat-toolbar class="table-header">
        <mat-icon class="header-icon">notifications</mat-icon>
        <h1 class="header-title">Email Notifications</h1>
        <span class="spacer"></span>
      </mat-toolbar>
      @if (loading()) { <mat-progress-bar class="loading-bar" mode="indeterminate"></mat-progress-bar> }
      <div class="notif-body">
        <p class="notif-sub">Manage what email alerts you receive from the system.</p>
        <div class="notif-row">
          <div class="notif-desc">
            <strong>Report signed</strong>
            <span>Get an email when a report is signed on a study you are assigned to.</span>
          </div>
          <mat-slide-toggle color="primary" [checked]="prefs().emailOnReportSigned"
                            (change)="toggle('emailOnReportSigned', $event.checked)">
          </mat-slide-toggle>
        </div>
        <div class="notif-row">
          <div class="notif-desc">
            <strong>STAT study arrived</strong>
            <span>Get an email whenever a STAT priority study arrives in the worklist.</span>
          </div>
          <mat-slide-toggle color="primary" [checked]="prefs().emailOnStatArrived"
                            (change)="toggle('emailOnStatArrived', $event.checked)">
          </mat-slide-toggle>
        </div>
      </div>
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    :host { display: block; }
    .table-holder { background: #fff; border: 1px solid #327ebd; margin-bottom: 24px; }
    .table-header {
      background: #327ebd; color: #fff; min-height: 64px; padding: 0 12px 0 20px; gap: 10px;
      .header-icon { font-size: 28px; width: 28px; height: 28px; }
      .header-title { font-size: 1.35rem; font-weight: 400; margin: 0; }
      .spacer { flex: 1 1 auto; }
    }
    .loading-bar { height: 3px; }
    .notif-body { padding: 20px 24px; }
    .notif-sub { margin: 0 0 20px; font-size: .88rem; color: #546e7a; }
    .notif-row {
      display: flex; align-items: center; gap: 16px;
      padding: 16px 0; border-bottom: 1px solid #eceff1;
    }
    .notif-row:last-child { border-bottom: none; }
    .notif-desc {
      flex: 1; display: flex; flex-direction: column; gap: 4px;
    }
    .notif-desc strong { font-size: .92rem; color: #263238; font-weight: 600; }
    .notif-desc span   { font-size: .82rem; color: #78909c; }
  `]
})
export class NotificationPrefsComponent implements OnInit {
  private readonly svc = inject(NotificationPrefService);
  private readonly snack = inject(MatSnackBar);

  readonly prefs = signal<NotifPrefs>({ emailOnReportSigned: false, emailOnStatArrived: false });
  readonly loading = signal(false);

  ngOnInit(): void {
    this.loading.set(true);
    this.svc.get().subscribe({
      next: (p: any) => { this.prefs.set(p); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  toggle(key: keyof NotifPrefs, value: boolean): void {
    const updated = { ...this.prefs(), [key]: value };
    this.prefs.set(updated);
    this.svc.update(updated).subscribe({
      next: () => this.snack.open('Preferences saved', undefined, { duration: 2000 }),
      error: () => this.snack.open('Save failed', 'Dismiss', { duration: 3000 }),
    });
  }
}
