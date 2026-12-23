import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ClinicianAccessService, MAX_PATIENT_ID, PatientAccess, cleanPatientId } from '../../core/services/clinician-access.service';
import { UserSummary } from '../../core/models/user.model';

export interface ClinicianPatientsDialogData { user: UserSummary; }

/** Which patients a doctor may see: an administrator adds and removes patient IDs here. */
@Component({
  selector: 'app-clinician-patients-dialog',
  standalone: true,
  imports: [FormsModule, DatePipe, MatButtonModule, MatDialogModule, MatIconModule, MatProgressSpinnerModule],
  template: `
    <div class="dlg-header">
      <mat-icon>medical_information</mat-icon>
      <div>
        <h2 mat-dialog-title>Patients of this doctor</h2>
        <p class="sub">{{ data.user.username }} &bull; {{ data.user.email }}</p>
      </div>
    </div>

    <mat-dialog-content>
      <p class="hint">The doctor sees the studies, signed reports and images of these patients only.</p>

      <form class="add" (ngSubmit)="add()">
        <input name="patientId" [(ngModel)]="newId" [maxlength]="maxId" placeholder="Patient ID (as on the study)"
               aria-label="Patient ID" autocomplete="off" [disabled]="busy()" />
        <button mat-flat-button color="primary" type="submit" [disabled]="busy() || !valid()">
          <mat-icon>person_add</mat-icon> Add patient
        </button>
      </form>

      @if (loading()) {
        <div class="center"><mat-spinner diameter="28"></mat-spinner></div>
      } @else if (error()) {
        <p class="err">{{ error() }}</p>
      } @else if (!grants().length) {
        <p class="empty">No patients assigned yet. Until you add one, this doctor sees an empty worklist.</p>
      } @else {
        <ul class="list">
          @for (g of grants(); track g.id) {
            <li>
              <span class="pid">{{ g.patientId }}</span>
              <span class="when">{{ g.grantedAt | date: 'dd MMM yyyy' }}</span>
              <button mat-icon-button type="button" (click)="remove(g)" [disabled]="busy()"
                      [attr.aria-label]="'Remove patient ' + g.patientId" title="Remove access">
                <mat-icon>close</mat-icon>
              </button>
            </li>
          }
        </ul>
      }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-flat-button mat-dialog-close>Done</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .dlg-header { display: flex; align-items: center; gap: 12px; padding: 20px 24px 0;
      mat-icon { color: #327ebd; font-size: 28px; width: 28px; height: 28px; flex-shrink: 0; }
      h2 { margin: 0; font-size: 1.1rem; font-weight: 600; color: #263238; }
      .sub { margin: 2px 0 0; font-size: .8rem; color: #78909c; } }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 12px 24px !important; min-width: 420px; }
    .hint { margin: 0 0 12px; font-size: .82rem; color: #607d8b; }
    .add { display: flex; gap: 8px; align-items: center; margin-bottom: 12px;
      input { flex: 1; padding: 8px 10px; border: 1px solid #b0bec5; border-radius: 6px; font-size: .9rem; } }
    .list { list-style: none; margin: 0; padding: 0; max-height: 260px; overflow: auto; border: 1px solid #e0e0e0; border-radius: 8px;
      li { display: flex; align-items: center; gap: 12px; padding: 4px 8px 4px 12px; border-bottom: 1px solid #eceff1; }
      li:last-child { border-bottom: 0; } }
    .pid { flex: 1; font-weight: 600; color: #263238; word-break: break-all; }
    .when { font-size: .75rem; color: #90a4ae; }
    .empty, .err { font-size: .85rem; margin: 8px 0; }
    .empty { color: #78909c; }
    .err { color: #c62828; }
    .center { display: flex; justify-content: center; padding: 16px; }
    mat-dialog-actions { padding: 8px 24px 20px !important; }
  `],
})
export class ClinicianPatientsDialogComponent {
  readonly data = inject<ClinicianPatientsDialogData>(MAT_DIALOG_DATA);
  private readonly service = inject(ClinicianAccessService);
  private readonly snackBar = inject(MatSnackBar);

  readonly maxId = MAX_PATIENT_ID;
  readonly grants = signal<PatientAccess[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  newId = '';

  constructor() {
    this.load();
  }

  valid(): boolean {
    return cleanPatientId(this.newId) !== null;
  }

  private load(): void {
    this.loading.set(true);
    this.service.forClinician(this.data.user.id).subscribe({
      next: (list) => { this.grants.set(list); this.error.set(''); this.loading.set(false); },
      error: () => { this.error.set('The list could not be loaded.'); this.loading.set(false); },
    });
  }

  add(): void {
    const id = cleanPatientId(this.newId);
    if (!id || this.busy()) return;
    if (this.grants().some((g) => g.patientId === id)) {
      this.snackBar.open(`"${id}" is already assigned`, 'OK');
      return;
    }
    this.busy.set(true);
    this.service.grant(this.data.user.id, id).subscribe({
      next: (g) => {
        this.grants.update((list) => [...list, g]);
        this.newId = '';
        this.busy.set(false);
      },
      error: (e: { status?: number }) => {
        this.snackBar.open(e.status === 409 ? `"${id}" is already assigned` : 'Could not add the patient', 'Dismiss', { panelClass: 'snack-error' });
        this.busy.set(false);
      },
    });
  }

  remove(g: PatientAccess): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.service.revoke(g.id).subscribe({
      next: () => { this.grants.update((list) => list.filter((x) => x.id !== g.id)); this.busy.set(false); },
      error: () => { this.snackBar.open('Could not remove the patient', 'Dismiss', { panelClass: 'snack-error' }); this.busy.set(false); },
    });
  }
}
