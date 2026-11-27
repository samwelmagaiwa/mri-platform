import { Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { UserService } from '../../core/services/user.service';
import { UserSummary } from '../../core/models/user.model';

export interface EditRolesDialogData { user: UserSummary; }

const ALL_ROLES: { name: string; label: string; desc: string }[] = [
  { name: 'ADMIN',         label: 'Admin',               desc: 'Full system access — user management, audit, monitoring' },
  { name: 'RADIOLOGIST',   label: 'Radiologist',          desc: 'Worklist, reports, critical results, DICOM viewer' },
  { name: 'RADIOLOGY_HOD', label: 'Radiology HOD',        desc: 'Head of Department — full radiology access plus audit, analytics and departments' },
  { name: 'TECHNICIAN',    label: 'Technician',           desc: 'Upload, scanner worklist, study booking, disc burn' },
  { name: 'ML_ENGINEER',   label: 'ML Engineer',          desc: 'AI models, analytics, research exports' },
  { name: 'CLINICIAN',     label: 'Referring Clinician',  desc: 'View study details, AI findings, critical result acknowledgement' },
];

@Component({
  selector: 'app-edit-roles-dialog',
  standalone: true,
  imports: [MatButtonModule, MatDialogModule, MatIconModule, MatProgressSpinnerModule],
  template: `
    <div class="dlg-header">
      <mat-icon>manage_accounts</mat-icon>
      <div>
        <h2 mat-dialog-title>Edit Roles</h2>
        <p class="sub">{{ data.user.username }} &bull; {{ data.user.email }}</p>
      </div>
    </div>

    <mat-dialog-content>
      <div class="role-list">
        @for (role of allRoles; track role.name) {
          <button type="button" class="role-row" [class.selected]="isSelected(role.name)"
                  (click)="toggle(role.name)">
            <span class="check">
              @if (isSelected(role.name)) { <mat-icon>check_circle</mat-icon> }
              @else { <mat-icon>radio_button_unchecked</mat-icon> }
            </span>
            <span class="role-info">
              <span class="role-name">{{ role.label }}</span>
              <span class="role-desc">{{ role.desc }}</span>
            </span>
          </button>
        }
      </div>
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close [disabled]="saving()">Cancel</button>
      <button mat-flat-button color="primary" (click)="save()"
              [disabled]="saving() || selected().length === 0">
        @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>save</mat-icon> }
        Save Roles
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .dlg-header {
      display: flex; align-items: center; gap: 12px;
      padding: 20px 24px 0;
      mat-icon { color: #327ebd; font-size: 28px; width: 28px; height: 28px; flex-shrink: 0; }
      h2 { margin: 0; font-size: 1.1rem; font-weight: 600; color: #263238; }
      .sub { margin: 2px 0 0; font-size: .8rem; color: #78909c; }
    }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 16px 24px !important; min-width: 400px; }
    .role-list { display: flex; flex-direction: column; gap: 8px; }
    .role-row {
      display: flex; align-items: flex-start; gap: 12px; padding: 12px 14px;
      border: 1px solid #e0e0e0; border-radius: 8px; background: #fafafa;
      cursor: pointer; text-align: left; transition: all .15s; width: 100%;
      &:hover { border-color: #90caf9; background: #e3f2fd; }
      &.selected { border-color: #327ebd; background: #e3f2fd; }
    }
    .check { mat-icon { font-size: 20px; width: 20px; height: 20px; margin-top: 1px; } }
    .role-row.selected .check mat-icon { color: #327ebd; }
    .role-row:not(.selected) .check mat-icon { color: #b0bec5; }
    .role-info { display: flex; flex-direction: column; gap: 2px; }
    .role-name { font-size: .9rem; font-weight: 600; color: #263238; }
    .role-desc { font-size: .78rem; color: #607d8b; }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
  `],
})
export class EditRolesDialogComponent {
  readonly data = inject<EditRolesDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<EditRolesDialogComponent>);
  private readonly userService = inject(UserService);
  private readonly snackBar = inject(MatSnackBar);

  readonly allRoles = ALL_ROLES;
  readonly saving = signal(false);
  readonly selected = signal<string[]>([...this.data.user.roles]);

  isSelected(role: string): boolean { return this.selected().includes(role); }

  toggle(role: string): void {
    this.selected.update(roles =>
      roles.includes(role) ? roles.filter(r => r !== role) : [...roles, role]
    );
  }

  save(): void {
    if (this.selected().length === 0) return;
    this.saving.set(true);
    this.userService.updateUser(this.data.user.id, { roles: this.selected() }).subscribe({
      next: (updated) => {
        this.snackBar.open(`Roles updated for "${updated.username}"`, 'OK', { panelClass: 'snack-success' });
        this.ref.close(updated);
      },
      error: (err: { error?: { error?: string } }) => {
        this.snackBar.open(err.error?.error ?? 'Failed to update roles', 'Dismiss', { panelClass: 'snack-error' });
        this.saving.set(false);
      },
    });
  }
}
