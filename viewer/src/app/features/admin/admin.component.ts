import { Component, OnInit, computed, inject, signal } from '@angular/core';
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
import { PermissionsService, FeaturePermission } from '../../core/services/permissions.service';
import { UserSummary } from '../../core/models/user.model';
import { AddUserDialogComponent } from './add-user-dialog.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { ClinicianPatientsDialogComponent } from './clinician-patients-dialog.component';
import { EditRolesDialogComponent } from './edit-roles-dialog.component';
import { SyncResultDialogComponent, SyncResultDialogData } from './sync-result-dialog.component';
import { PacsImportDialogComponent } from './pacs-import-dialog.component';

/** Display metadata for each feature row in the matrix. */
interface FeatureMeta {
  featureKey: string;
  section?: string;
  label: string;
  icon: string;
}

/** All features in display order — section marks a new group header above this row. */
export const FEATURES: FeatureMeta[] = [
  { featureKey: 'statistics_dashboard', section: 'Overview', label: 'Statistics / Dashboard',   icon: 'insights'           },
  { featureKey: 'platform_monitoring',                        label: 'Platform Monitoring',       icon: 'monitor_heart'      },
  { featureKey: 'worklist',             section: 'Clinical', label: 'Worklist',                  icon: 'list'               },
  { featureKey: 'study_viewer',                               label: 'Study Details & DICOM Viewer', icon: 'medical_information' },
  { featureKey: 'report_editor',                              label: 'Report Editor',             icon: 'edit_note'          },
  { featureKey: 'critical_results',                           label: 'Critical Results',          icon: 'priority_high'      },
  { featureKey: 'scanner_worklist',                           label: 'Scanner Worklist',          icon: 'event_note'         },
  { featureKey: 'intake',                                     label: 'Intake (24 h View)',         icon: 'inbox'              },
  { featureKey: 'fhir_orders',                                label: 'FHIR Orders',               icon: 'medication'         },
  { featureKey: 'report_templates',                           label: 'Report Templates',          icon: 'description'        },
  { featureKey: 'upload_studies',                             label: 'Upload Studies',            icon: 'cloud_upload'       },
  { featureKey: 'disc_burn',                                  label: 'Disc Burn (CD/DVD)',        icon: 'album'              },
  { featureKey: 'ai_findings',          section: 'AI & Research', label: 'AI Findings Review',   icon: 'biotech'            },
  { featureKey: 'ai_models',                                  label: 'AI Model Management',       icon: 'memory'             },
  { featureKey: 'ai_analytics',                               label: 'AI Analytics',              icon: 'analytics'          },
  { featureKey: 'research_export',                            label: 'Research Export',           icon: 'science'            },
  { featureKey: 'slicer_access',                              label: '3D Slicer Access',          icon: 'view_in_ar'         },
  { featureKey: 'user_management',      section: 'Administration', label: 'User Management',     icon: 'people'             },
  { featureKey: 'departments',                                label: 'Departments',               icon: 'business'           },
  { featureKey: 'dicom_nodes',                                label: 'DICOM Nodes',               icon: 'wifi'               },
  { featureKey: 'audit_log',                                  label: 'Audit Log',                 icon: 'assignment'         },
];

export const ALL_ROLES = ['ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN', 'ML_ENGINEER', 'CLINICIAN'] as const;
export type AppRole = typeof ALL_ROLES[number];

const ROLE_LABELS: Record<AppRole, string> = {
  ADMIN: 'Admin', RADIOLOGIST: 'Radiologist', RADIOLOGY_HOD: 'R.HOD',
  TECHNICIAN: 'Technician', ML_ENGINEER: 'ML Engineer', CLINICIAN: 'Clinician',
};

interface SyncResult {
  registered: number; skipped: number; failed: number; errors: string[];
}

type UserFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';
type UserSortKey = 'username' | 'email' | 'status' | 'createdAt';

@Component({
  selector: 'app-admin',
  standalone: true,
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
  styleUrl: './admin.component.scss',
})
export class AdminComponent implements OnInit {
  private readonly userService = inject(UserService);
  private readonly permSvc = inject(PermissionsService);
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);

  // ── Permission matrix ──────────────────────────────────────────────────────
  readonly features = FEATURES;
  readonly allRoles = ALL_ROLES;
  readonly roleLabels = ROLE_LABELS;

  /** Local draft of the matrix — editable by admin; starts from the PermissionsService. */
  readonly draft = signal<FeaturePermission[]>([]);
  readonly showPermMatrix = signal(false);
  readonly permDirty = signal(false);
  readonly permSaving = signal(false);
  readonly permSaved = signal(false);

  togglePermMatrix(): void { this.showPermMatrix.update(v => !v); }

  isAllowed(featureKey: string, role: string): boolean {
    return this.draft().some((p) => p.featureKey === featureKey && p.role === role && p.allowed);
  }

  togglePerm(featureKey: string, role: string): void {
    if (role === 'ADMIN') return; // Admin always has full access
    this.draft.update((list) => {
      const existing = list.find((p) => p.featureKey === featureKey && p.role === role);
      if (existing) {
        return list.map((p) =>
          p.featureKey === featureKey && p.role === role ? { ...p, allowed: !p.allowed } : p,
        );
      }
      // Row absent from DB (e.g. new role not yet migrated) — add it as granted
      return [...list, { featureKey, role, allowed: true }];
    });
    this.permDirty.set(true);
    this.permSaved.set(false);
  }

  savePermissions(): void {
    this.permSaving.set(true);
    this.permSvc.saveAll(this.draft()).subscribe({
      next: (saved) => {
        this.draft.set(saved);
        this.permSaving.set(false);
        this.permDirty.set(false);
        this.permSaved.set(true);
        setTimeout(() => this.permSaved.set(false), 3000);
        this.snackBar.open('Role permissions saved', 'OK', { panelClass: 'snack-success' });
      },
      error: () => {
        this.permSaving.set(false);
        this.snackBar.open('Failed to save permissions', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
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
    this.permSvc.load().subscribe(() => {
      this.draft.set([...this.permSvc.permissions()]);
    });
    if (this.draft().length === 0) {
      this.draft.set([...this.permSvc.permissions()]);
    }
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
      case 'ML_ENGINEER':   return 'role-ml';
      default:              return 'role-other';
    }
  }

  openCreateUserDialog(): void {
    this.dialog.open(AddUserDialogComponent, { width: '480px' })
      .afterClosed().subscribe((user: UserSummary | undefined) => {
        if (user) { this.users.update((list) => [...list, user]); this.clampUserPage(); }
      });
  }

  openPatientsDialog(user: UserSummary): void {
    this.dialog.open(ClinicianPatientsDialogComponent, { width: '520px', data: { user } });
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
