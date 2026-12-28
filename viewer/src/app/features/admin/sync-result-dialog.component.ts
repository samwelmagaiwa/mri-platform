import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

export interface SyncResultDialogData {
  registered: number;
  skipped: number;
  failed: number;
  errors: string[];
  source: 'sync' | 'import';
}

@Component({
    selector: 'app-sync-result-dialog',
    imports: [MatButtonModule, MatDialogModule, MatIconModule],
    template: `
    <div class="dlg-header">
      <mat-icon [class]="data.failed > 0 ? 'icon-warn' : 'icon-ok'">
        {{ data.failed > 0 ? 'warning' : 'check_circle' }}
      </mat-icon>
      <h2 mat-dialog-title>
        {{ data.source === 'sync' ? 'Sync All — Result' : 'Import — Result' }}
      </h2>
    </div>
    <mat-dialog-content>
      <div class="stat-row">
        <div class="stat-tile green">
          <mat-icon>check_circle</mat-icon>
          <span class="num">{{ data.registered }}</span>
          <span class="lbl">Imported</span>
        </div>
        <div class="stat-tile grey">
          <mat-icon>remove_circle_outline</mat-icon>
          <span class="num">{{ data.skipped }}</span>
          <span class="lbl">Already existed</span>
        </div>
        <div class="stat-tile red">
          <mat-icon>warning</mat-icon>
          <span class="num">{{ data.failed }}</span>
          <span class="lbl">Failed</span>
        </div>
      </div>
      @if (data.errors.length > 0) {
        <div class="errors-section">
          <div class="errors-title"><mat-icon>error_outline</mat-icon> Error details</div>
          <ul class="errors-list">
            @for (err of data.errors; track err) { <li>{{ err }}</li> }
          </ul>
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button color="primary" mat-dialog-close>Close</button>
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header {
      display: flex; align-items: center; gap: 10px;
      padding: 20px 24px 0;
      mat-icon { font-size: 26px; width: 26px; height: 26px; }
      mat-icon.icon-ok   { color: #43a047; }
      mat-icon.icon-warn { color: #e53935; }
      h2 { margin: 0; font-size: 1.15rem; font-weight: 600; color: #263238; }
    }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 20px 24px !important; min-width: 360px; }
    .stat-row {
      display: flex; gap: 12px;
      @media (max-width: 480px) { flex-direction: column; }
    }
    .stat-tile {
      flex: 1; border-radius: 8px; padding: 18px 12px 14px;
      display: flex; flex-direction: column; align-items: center; gap: 4px;
      mat-icon { font-size: 28px; width: 28px; height: 28px; opacity: .9; }
      .num { font-size: 2rem; font-weight: 700; line-height: 1; }
      .lbl { font-size: .75rem; letter-spacing: .05em; text-transform: uppercase; opacity: .85; }
      color: #fff;
    }
    .stat-tile.green { background: #43a047; }
    .stat-tile.grey  { background: #78909c; }
    .stat-tile.red   { background: #e53935; }
    .errors-section  { margin-top: 20px; }
    .errors-title {
      display: flex; align-items: center; gap: 6px;
      font-size: .85rem; font-weight: 600; color: #c62828; margin-bottom: 8px;
      mat-icon { font-size: 18px; width: 18px; height: 18px; }
    }
    .errors-list {
      margin: 0; padding-left: 18px; font-size: .82rem; color: #546e7a; line-height: 1.6;
    }
    mat-dialog-actions { padding: 8px 24px 20px !important; }
  `]
})
export class SyncResultDialogComponent {
  readonly data: SyncResultDialogData = inject(MAT_DIALOG_DATA);
}
