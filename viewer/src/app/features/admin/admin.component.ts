import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { UserService } from '../../core/services/user.service';
import { APP_ROLES, AppRole, Feature, rolesFor } from '../../core/auth/feature-access';
import { UserSummary } from '../../core/models/user.model';
import { AddUserDialogComponent } from './add-user-dialog.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { EditRolesDialogComponent } from './edit-roles-dialog.component';
import { SyncResultDialogComponent, SyncResultDialogData } from './sync-result-dialog.component';
import { PacsImportDialogComponent } from './pacs-import-dialog.component';

/** How each row of the access table is named on screen. */
interface FeatureMeta {
  section?: string;
  label: string;
  icon: string;
}

/**
 * Rows in display order; `section` starts a new group above its row. Typed by `Feature`, so a capability added to
 * `access-matrix.json` does not compile until it has a name here.
 */
const FEATURE_META: Record<Feature, FeatureMeta> = {
  statistics_dashboard:       { section: 'Overview', label: 'Statistics dashboard', icon: 'insights' },
  platform_monitoring:        { label: 'Platform monitoring', icon: 'monitor_heart' },

  worklist:                   { section: 'Clinical', label: 'Worklist', icon: 'list' },
  study_viewer:               { label: 'Study details & DICOM viewer', icon: 'medical_information' },
  study_triage:               { label: 'Set priority & see corrections', icon: 'low_priority' },
  study_export:               { label: 'Download & send DICOM images', icon: 'download' },
  disc_burn:                  { label: 'Burn CD/DVD', icon: 'album' },
  remote_retrieve:            { label: 'Retrieve from other PACS', icon: 'move_to_inbox' },
  dicom_annotate:             { label: 'Save measurements & annotations', icon: 'straighten' },
  report_editor:              { label: 'Write & sign reports', icon: 'edit_note' },
  report_templates:           { label: 'Use report templates', icon: 'description' },
  report_template_management: { label: 'Create & edit report templates', icon: 'note_add' },
  critical_results:           { label: 'Critical results', icon: 'priority_high' },
  peer_review:                { label: 'Peer review', icon: 'rate_review' },
  peer_review_oversight:      { label: 'Oversee all peer reviews', icon: 'supervisor_account' },
  scanner_worklist:           { label: 'Scanner worklist', icon: 'event_note' },
  scanner_booking:            { label: 'Book scanner exams', icon: 'event_available' },
  intake:                     { label: 'Intake (24 h view)', icon: 'inbox' },
  fhir_orders:                { label: 'FHIR orders', icon: 'medication' },
  fhir_order_management:      { label: 'Create & match orders', icon: 'link' },
  upload_studies:             { label: 'Upload studies', icon: 'cloud_upload' },
  study_correction:           { label: 'Correct, merge & split studies', icon: 'build' },
  pacs_connection:            { label: 'PACS connection status & tests', icon: 'settings_ethernet' },
  clinician_portal:           { label: 'My Patients portal', icon: 'people_outline' },

  ai_findings:                { section: 'AI & Research', label: 'View AI findings', icon: 'biotech' },
  ai_review:                  { label: 'Run & review AI', icon: 'fact_check' },
  ai_models:                  { label: 'AI model registry', icon: 'memory' },
  ai_model_management:        { label: 'Register & approve AI models', icon: 'verified' },
  ai_analytics:               { label: 'AI analytics', icon: 'analytics' },
  research_export:            { label: 'Research export', icon: 'science' },
  research_export_review:     { label: 'Approve research exports', icon: 'task_alt' },
  slicer_access:              { label: '3D Slicer', icon: 'view_in_ar' },

  departments:                { section: 'Administration', label: 'Departments', icon: 'business' },
  audit_log:                  { label: 'Audit log', icon: 'assignment' },
  user_management:            { label: 'User management', icon: 'people' },
  study_delete:               { label: 'Delete studies', icon: 'delete_forever' },
  dicom_nodes:                { label: 'DICOM nodes', icon: 'wifi' },
  system_settings:            { label: 'System settings', icon: 'settings' },
};

export const FEATURES = (Object.keys(FEATURE_META) as Feature[])
  .map((featureKey) => ({ featureKey, ...FEATURE_META[featureKey] }));

const ROLE_LABELS: Record<AppRole, string> = {
  ADMIN: 'Admin', RADIOLOGIST: 'Radiologist', RADIOLOGY_HOD: 'R.HOD',
  TECHNICIAN: 'Technician', CLINICIAN: 'Clinician',
};

interface SyncResult {
  registered: number; skipped: number; failed: number; errors: string[];
}

type UserFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';
type UserSortKey = 'username' | 'email' | 'status' | 'createdAt';

@Component({
    selector: 'app-admin',
    imports: [
        CommonModule,
        ReactiveFormsModule,
        MatInputModule,
        MatFormFieldModule,
        MatIconModule,
        MatButtonModule,
        MatButtonToggleModule,
        MatProgressBarModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        MatToolbarModule,
        MatSortModule,
        MatPaginatorModule,
        MatDialogModule,
    ],
    templateUrl: './admin.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './admin.component.scss'
})
export class AdminComponent implements OnInit {
  private readonly userService = inject(UserService);
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);

  // ── Role permissions (read-only) ───────────────────────────────────────────
  // What each role can do is fixed by the server; access changes by giving a user a role.
  readonly features = FEATURES;
  readonly allRoles = APP_ROLES;
  readonly roleLabels = ROLE_LABELS;
  readonly showPermMatrix = signal(false);

  togglePermMatrix(): void { this.showPermMatrix.update(v => !v); }

  isAllowed(featureKey: Feature, role: AppRole): boolean {
    return rolesFor(featureKey).includes(role);
  }

  // ── Users ──────────────────────────────────────────────────────────────────
  readonly users = signal<UserSummary[]>([]);
  readonly loading = signal(false);
  readonly busyUserId = signal<string | null>(null);
  readonly syncing = signal(false);

  readonly userSearch = signal('');
  readonly userFilter = signal<UserFilter>('ALL');
  readonly userSort = signal<Sort>({ active: 'createdAt', direction: 'desc' });
  readonly userPageIndex = signal(0);
  readonly userPageSize = signal(10);
  readonly pageSizeOptions = [5, 10, 25, 50];

  readonly userCounts = computed(() => {
    const list = this.users();
    const active = list.filter((u) => u.active).length;
    return { ALL: list.length, ACTIVE: active, INACTIVE: list.length - active };
  });

  readonly filteredUsers = computed(() => {
    const q = this.userSearch().trim().toLowerCase();
    const f = this.userFilter();
    return this.users().filter((u) => {
      if (f === 'ACTIVE' && !u.active) return false;
      if (f === 'INACTIVE' && u.active) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.roles.some((r) => r.toLowerCase().includes(q))
      );
    });
  });

  readonly sortedUsers = computed(() => {
    const { active, direction } = this.userSort();
    const rows = [...this.filteredUsers()];
    if (!active || !direction) return rows;
    const dir = direction === 'asc' ? 1 : -1;
    const key = active as UserSortKey;
    return rows.sort((a, b) => {
      let cmp: number;
      switch (key) {
        case 'email':    cmp = a.email.localeCompare(b.email); break;
        case 'status':   cmp = Number(b.active) - Number(a.active); break;
        case 'createdAt': cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(); break;
        default:          cmp = a.username.localeCompare(b.username);
      }
      return cmp * dir;
    });
  });

  readonly userRows = computed(() => {
    const start = this.userPageIndex() * this.userPageSize();
    return this.sortedUsers().slice(start, start + this.userPageSize());
  });

  ngOnInit(): void {
    this.loadUsers();
  }

  loadUsers(): void {
    this.loading.set(true);
    this.userService.listUsers().subscribe({
      next: (list) => { this.users.set(list); this.clampUserPage(); this.loading.set(false); },
      error: () => {
        this.snackBar.open('Failed to load users from database', 'Dismiss', { panelClass: 'snack-error' });
        this.loading.set(false);
      },
    });
  }

  onUserSearch(value: string): void { this.userSearch.set(value); this.userPageIndex.set(0); }
  onUserFilter(value: UserFilter): void { this.userFilter.set(value); this.userPageIndex.set(0); }
  onUserSort(sort: Sort): void { this.userSort.set(sort); }
  onUserPage(event: PageEvent): void { this.userPageIndex.set(event.pageIndex); this.userPageSize.set(event.pageSize); }

  private clampUserPage(): void {
    const last = Math.max(0, Math.ceil(this.filteredUsers().length / this.userPageSize()) - 1);
    if (this.userPageIndex() > last) this.userPageIndex.set(last);
  }

  userRowNumber(i: number): number { return this.userPageIndex() * this.userPageSize() + i + 1; }
  initials(username: string): string { return username.substring(0, 2).toUpperCase(); }

  roleClass(role: string): string {
    switch (role) {
      case 'ADMIN':         return 'role-admin';
      case 'RADIOLOGIST':   return 'role-radiologist';
      case 'RADIOLOGY_HOD': return 'role-hod';
      case 'TECHNICIAN':    return 'role-technician';
      default:              return 'role-other';
    }
  }

  openCreateUserDialog(): void {
    this.dialog.open(AddUserDialogComponent, { width: '480px' })
      .afterClosed().subscribe((user: UserSummary | undefined) => {
        if (user) { this.users.update((list) => [...list, user]); this.clampUserPage(); }
      });
  }

  openEditRolesDialog(user: UserSummary): void {
    this.dialog.open(EditRolesDialogComponent, { width: '480px', data: { user } })
      .afterClosed().subscribe((updated: UserSummary | undefined) => {
        if (updated) {
          this.users.update((list) => list.map((u) => (u.id === updated.id ? updated : u)));
        }
      });
  }

  toggleActive(user: UserSummary): void {
    const action = user.active ? 'deactivate' : 'activate';
    const label = action.charAt(0).toUpperCase() + action.slice(1);
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: `${label} user "${user.username}"?`, danger: user.active },
      width: '400px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.busyUserId.set(user.id);
      this.userService.updateUser(user.id, { active: !user.active }).subscribe({
        next: (updated) => {
          this.busyUserId.set(null);
          this.users.update((list) => list.map((u) => (u.id === updated.id ? updated : u)));
          this.clampUserPage();
          this.snackBar.open(`User "${updated.username}" ${updated.active ? 'activated' : 'deactivated'}`, 'OK', { panelClass: 'snack-success' });
        },
        error: (err) => {
          this.busyUserId.set(null);
          this.snackBar.open(err.error?.error ?? 'Failed to update user', 'Dismiss', { panelClass: 'snack-error' });
        },
      });
    });
  }

  openPacsImportDialog(): void {
    this.dialog.open(PacsImportDialogComponent, { width: '900px', maxWidth: '95vw' });
  }

  syncFromPacs(): void {
    this.syncing.set(true);
    this.http.post<SyncResult>('/api/v1/admin/pacs/sync', null).subscribe({
      next: (result) => { this.syncing.set(false); this.openSyncResultDialog(result, 'sync'); },
      error: () => {
        this.syncing.set(false);
        this.snackBar.open('Could not reach Orthanc PACS. Is the service running?', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  private openSyncResultDialog(result: SyncResult, source: 'sync' | 'import'): void {
    const data: SyncResultDialogData = { ...result, source };
    this.dialog.open(SyncResultDialogComponent, { width: '440px', data });
  }
}
