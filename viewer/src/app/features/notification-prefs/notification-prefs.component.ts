import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { NotificationPrefService } from '../../core/services/study.service';

interface NotifPrefs { emailOnReportSigned: boolean; emailOnStatArrived: boolean; }

@Component({
  selector: 'app-notification-prefs',
  standalone: true,
  imports: [
    CommonModule,
    MatButtonModule, MatCardModule, MatIconModule,
    MatSlideToggleModule, MatProgressBarModule,
  ],
  template: `
    <mat-card class="notif-card">
      <mat-card-header>
        <mat-icon mat-card-avatar>notifications</mat-icon>
        <mat-card-title>Email Notifications</mat-card-title>
        <mat-card-subtitle>Manage what emails you receive</mat-card-subtitle>
      </mat-card-header>
      @if (loading()) { <mat-progress-bar mode="indeterminate"></mat-progress-bar> }
      <mat-card-content>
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
      </mat-card-content>
    </mat-card>
  `,
  styles: [`
    .notif-card { max-width: 560px; }
    .notif-row { display: flex; align-items: center; gap: 16px; padding: 16px 0; border-bottom: 1px solid #eceff1;
      &:last-child { border-bottom: none; } }
    .notif-desc { flex: 1; display: flex; flex-direction: column; gap: 2px;
      strong { font-size: .9rem; color: #263238; }
      span   { font-size: .8rem; color: #78909c; }
    }
  `],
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
