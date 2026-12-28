import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AuthService } from '../../core/auth/auth.service';

/** GET/PUT /api/v1/pacs-connection */
export interface PacsConnection {
  aeTitle: string | null;
  hostIp: string | null;
  hostName: string | null;
  port: number;
  services: string[];
  listeningOnNetwork: boolean;
  bindAddress: string;
  hostNameResolvesTo: string[];
  warnings: string[];
  note: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

const IPV4 = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const HOST = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

/**
 * "PACS-to-scanner settings": what the vendor engineer enters on a scanner so it can send images
 * to this PACS and read its worklist. The AE title is read live from the PACS and the port is the
 * published one; an admin keeps the server address up to date here when the server moves.
 */
@Component({
    selector: 'app-pacs-connection-dialog',
    imports: [DatePipe, ReactiveFormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule,
        MatInputModule, MatProgressSpinnerModule, MatTooltipModule],
    template: `
    <div class="dlg-header">
      <mat-icon>settings_input_antenna</mat-icon>
      <div>
        <h2 mat-dialog-title>PACS-to-scanner settings</h2>
        <p class="sub">Enter these on the scanner (worklist, storage and storage commitment destination)</p>
      </div>
    </div>

    <mat-dialog-content>
      @if (loading()) {
        <div class="center"><mat-spinner diameter="32"></mat-spinner></div>
      } @else if (loadError()) {
        <div class="msg bad" role="alert"><mat-icon>error_outline</mat-icon> {{ loadError() }}</div>
      } @else if (s()) {
        @let c = s()!;
        @if (c.listeningOnNetwork) {
          <div class="msg ok-banner" role="status">
            <mat-icon>check_circle</mat-icon>
            <span><strong>Scanners can connect.</strong> The PACS accepts DICOM from the network
              (ORTHANC_DICOM_BIND={{ c.bindAddress }}).</span>
          </div>
        } @else {
          <div class="msg warn" role="alert">
            <mat-icon>warning_amber</mat-icon>
            <span><strong>No scanner can connect yet.</strong> The PACS only accepts DICOM from this server itself
              (ORTHANC_DICOM_BIND={{ c.bindAddress }}). Set ORTHANC_DICOM_BIND=0.0.0.0 in .env, then run
              <code>docker compose up -d orthanc api</code>.</span>
          </div>
        }
        @for (w of c.warnings; track w) {
          <div class="msg warn" role="alert"><mat-icon>warning_amber</mat-icon><span>{{ w }}</span></div>
        }

        <table class="settings" aria-label="Scanner settings">
          <tr>
            <th scope="row">Called AE title</th>
            <td class="mono">{{ c.aeTitle ?? '—' }}</td>
            <td class="copy-cell">@if (c.aeTitle) { <button mat-icon-button (click)="copy(c.aeTitle)" matTooltip="Copy" aria-label="Copy AE title"><mat-icon>content_copy</mat-icon></button> }</td>
          </tr>
          <tr>
            <th scope="row">IP address</th>
            <td class="mono">{{ c.hostIp ?? 'Not set' }}</td>
            <td class="copy-cell">@if (c.hostIp) { <button mat-icon-button (click)="copy(c.hostIp)" matTooltip="Copy" aria-label="Copy IP address"><mat-icon>content_copy</mat-icon></button> }</td>
          </tr>
          <tr>
            <th scope="row">Port</th>
            <td class="mono">{{ c.port }}</td>
            <td class="copy-cell"><button mat-icon-button (click)="copy('' + c.port)" matTooltip="Copy" aria-label="Copy port"><mat-icon>content_copy</mat-icon></button></td>
          </tr>
          <tr>
            <th scope="row">Host name <span class="opt">(optional)</span></th>
            <td class="mono">{{ c.hostName ?? '—' }}
              @if (c.hostName && c.hostNameResolvesTo.length) { <span class="hint">→ {{ c.hostNameResolvesTo.join(', ') }}</span> }
            </td>
            <td class="copy-cell">@if (c.hostName) { <button mat-icon-button (click)="copy(c.hostName)" matTooltip="Copy" aria-label="Copy host name"><mat-icon>content_copy</mat-icon></button> }</td>
          </tr>
          <tr>
            <th scope="row">Use it for</th>
            <td colspan="2"><ul class="services">@for (sv of c.services; track sv) { <li>{{ sv }}</li> }</ul></td>
          </tr>
        </table>
        @if (c.note && !editing()) { <p class="note"><mat-icon>sticky_note_2</mat-icon><span>{{ c.note }}</span></p> }

        @if (editing()) {
          <form [formGroup]="form" id="pacsForm" (ngSubmit)="save()" class="edit">
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>Server IP address</mat-label>
              <input matInput formControlName="hostIp" placeholder="192.168.236.19" autocomplete="off">
              <mat-hint>The server's address on the hospital network</mat-hint>
              @if (form.controls.hostIp.hasError('pattern')) { <mat-error>Not a valid IPv4 address</mat-error> }
            </mat-form-field>
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>Host name (optional)</mat-label>
              <input matInput formControlName="hostName" placeholder="pacs.mloganzila.or.tz" autocomplete="off">
              @if (form.controls.hostName.hasError('pattern')) { <mat-error>Not a valid host name</mat-error> }
            </mat-form-field>
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>Note for engineers (optional)</mat-label>
              <textarea matInput formControlName="note" rows="2" maxlength="500"></textarea>
            </mat-form-field>
            <p class="small">The AE title and port come from the PACS configuration (<code>.env</code>) and cannot be
              changed here.</p>
            @if (saveError()) { <div class="msg bad" role="alert">{{ saveError() }}</div> }
          </form>
        } @else if (c.updatedAt) {
          <p class="small">Last changed {{ c.updatedAt | date: 'd MMM y, HH:mm' }} by {{ c.updatedBy ?? 'unknown' }}</p>
        }
      }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      @if (editing()) {
        <button mat-stroked-button type="button" (click)="cancelEdit()" [disabled]="saving()">Cancel</button>
        <button mat-flat-button color="primary" type="submit" form="pacsForm" [disabled]="form.invalid || saving()">
          @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>save</mat-icon> } Save
        </button>
      } @else {
        @if (isAdmin() && s()) {
          <button mat-stroked-button type="button" (click)="startEdit()"><mat-icon>edit</mat-icon> Change server address</button>
        }
        <button mat-flat-button color="primary" mat-dialog-close>Close</button>
      }
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header { display: flex; align-items: center; gap: 12px; padding: 20px 24px 0;
      mat-icon { color: #327ebd; flex-shrink: 0; } h2 { margin: 0; padding: 0 !important; font-size: 1.15rem; font-weight: 600; }
      .sub { margin: 2px 0 0; color: #607d8b; font-size: .82rem; } }
    mat-dialog-content { padding: 14px 24px !important; box-sizing: border-box; }
    .center { display: flex; justify-content: center; padding: 24px; }
    .msg { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 4px; margin-bottom: 10px;
      font-size: .86rem; mat-icon { flex-shrink: 0; } }
    .msg.warn { background: #fff3e0; color: #8a4b00; mat-icon { color: #ef6c00; } }
    .msg.bad { background: #ffebee; color: #b71c1c; }
    .msg.ok-banner { background: #e8f5e9; color: #1b5e20; mat-icon { color: #2e7d32; } }
    .msg code { font-size: .8rem; background: rgba(0, 0, 0, .06); padding: 0 4px; border-radius: 3px; }
    .settings { width: 100%; border-collapse: collapse; margin: 4px 0 10px; font-size: .9rem;
      th { text-align: left; font-weight: 500; color: #546e7a; width: 38%; padding: 6px 8px 6px 0; vertical-align: top; }
      td { padding: 4px 0; vertical-align: top; text-align: left; }
      td.copy-cell { width: 44px; text-align: right; }
      tr { border-bottom: 1px solid #eceff1; } }
    .mono { font-family: 'Roboto Mono', ui-monospace, monospace; font-weight: 600; color: #263238; overflow-wrap: anywhere; }
    .opt, .hint { color: #90a4ae; font-weight: 400; font-size: .8rem; }
    .services { margin: 0; padding-left: 18px; color: #37474f; li { margin: 2px 0; } }
    .note { display: flex; gap: 6px; align-items: flex-start; color: #455a64; font-size: .82rem; margin: 6px 0;
      mat-icon { font-size: 18px; width: 18px; height: 18px; flex-shrink: 0; color: #78909c; } }
    .edit { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
    .small { color: #78909c; font-size: .78rem; margin: 6px 0 0; }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; flex-wrap: wrap; }
    @media (max-width: 600px) { mat-dialog-content { padding: 12px 16px !important; } .settings th { width: 45%; } }
  `]
})
export class PacsConnectionDialogComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly snackBar = inject(MatSnackBar);
  // CDK Clipboard also works over plain HTTP (navigator.clipboard needs HTTPS or localhost).
  private readonly clipboard = inject(Clipboard);
  private readonly auth = inject(AuthService);

  readonly s = signal<PacsConnection | null>(null);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly saveError = signal<string | null>(null);
  readonly isAdmin = computed(() => (this.auth.currentUser()?.roles ?? []).includes('ADMIN'));

  readonly form = this.fb.nonNullable.group({
    hostIp: ['', [Validators.required, Validators.pattern(IPV4)]],
    hostName: ['', [Validators.pattern(HOST)]],
    note: ['', [Validators.maxLength(500)]],
  });

  ngOnInit(): void {
    this.http.get<PacsConnection>('/api/v1/pacs-connection').subscribe({
      next: c => { this.s.set(c); this.loading.set(false); },
      error: err => {
        this.loadError.set(err.error?.error ?? 'Could not load the PACS settings');
        this.loading.set(false);
      },
    });
  }

  copy(value: string): void {
    this.snackBar.open(this.clipboard.copy(value) ? `Copied ${value}` : 'Copy not available', undefined,
      { duration: 1800 });
  }

  startEdit(): void {
    const c = this.s();
    this.form.setValue({ hostIp: c?.hostIp ?? '', hostName: c?.hostName ?? '', note: c?.note ?? '' });
    this.saveError.set(null);
    this.editing.set(true);
  }

  cancelEdit(): void {
    this.editing.set(false);
  }

  save(): void {
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.saveError.set(null);
    this.http.put<PacsConnection>('/api/v1/pacs-connection', {
      hostIp: v.hostIp.trim(), hostName: v.hostName.trim() || null, note: v.note.trim() || null,
    }).subscribe({
      next: c => {
        this.s.set(c);
        this.saving.set(false);
        this.editing.set(false);
        this.snackBar.open('PACS settings saved', 'OK', { duration: 3000 });
      },
      error: err => {
        const fields = err.error?.fields ? Object.values(err.error.fields).join('; ') : '';
        this.saveError.set(fields || err.error?.error || err.error?.message || 'Could not save the settings');
        this.saving.set(false);
      },
    });
  }
}
