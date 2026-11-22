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
import { UserSummary } from '../../core/models/user.model';
import { AddUserDialogComponent } from './add-user-dialog.component';
import { EditRolesDialogComponent } from './edit-roles-dialog.component';
import { SyncResultDialogComponent, SyncResultDialogData } from './sync-result-dialog.component';
import { PacsImportDialogComponent } from './pacs-import-dialog.component';

/** Role-to-module permission matrix shown in the admin dashboard. */
interface PermRow {
  section?: string;
  label: string;
  icon: string;
  admin: boolean; radiologist: boolean; technician: boolean; ml: boolean; clinician: boolean;
}

const PERM_MATRIX: PermRow[] = [
  // Overview
  { section: 'Overview', label: 'Statistics / Dashboard', icon: 'insights',
    admin: true,  radiologist: false, technician: false, ml: false, clinician: false },
  { label: 'Platform Monitoring', icon: 'monitor_heart',
    admin: true,  radiologist: false, technician: false, ml: false, clinician: false },
  // Clinical
  { section: 'Clinical', label: 'Worklist', icon: 'list',
    admin: true,  radiologist: true,  technician: true,  ml: true,  clinician: true  },
  { label: 'Study Details & DICOM Viewer', icon: 'medical_information',
    admin: true,  radiologist: true,  technician: true,  ml: false, clinician: true  },
  { label: 'Report Editor', icon: 'edit_note',
    admin: true,  radiologist: true,  technician: false, ml: false, clinician: false },
  { label: 'Critical Results', icon: 'priority_high',
    admin: true,  radiologist: true,  technician: false, ml: false, clinician: false },
  { label: 'Scanner Worklist', icon: 'event_note',
    admin: true,  radiologist: true,  technician: true,  ml: false, clinician: false },
  { label: 'FHIR Orders', icon: 'medication',
    admin: true,  radiologist: true,  technician: true,  ml: false, clinician: false },
  { label: 'Report Templates', icon: 'description',
    admin: true,  radiologist: true,  technician: false, ml: false, clinician: false },
  { label: 'Upload Studies', icon: 'cloud_upload',
    admin: true,  radiologist: false, technician: true,  ml: false, clinician: false },
  { label: 'Disc Burn (CD/DVD)', icon: 'album',
    admin: true,  radiologist: true,  technician: true,  ml: false, clinician: false },
  // AI & Research
  { section: 'AI & Research', label: 'AI Findings Review', icon: 'biotech',
    admin: true,  radiologist: true,  technician: false, ml: true,  clinician: true  },
  { label: 'AI Model Management', icon: 'memory',
    admin: true,  radiologist: true,  technician: false, ml: true,  clinician: false },
  { label: 'AI Analytics', icon: 'analytics',
    admin: true,  radiologist: false, technician: false, ml: true,  clinician: false },
  { label: 'Research Export', icon: 'science',
    admin: true,  radiologist: true,  technician: false, ml: true,  clinician: false },
  { label: '3D Slicer Access', icon: 'view_in_ar',
    admin: true,  radiologist: true,  technician: false, ml: true,  clinician: false },
  // Administration
  { section: 'Administration', label: 'User Management', icon: 'people',
    admin: true,  radiologist: false, technician: false, ml: false, clinician: false },
  { label: 'Departments', icon: 'business',
    admin: true,  radiologist: false, technician: false, ml: false, clinician: false },
  { label: 'DICOM Nodes', icon: 'wifi',
    admin: true,  radiologist: false, technician: false, ml: false, clinician: false },
  { label: 'Audit Log', icon: 'assignment',
    admin: true,  radiologist: false, technician: false, ml: false, clinician: false },
];

interface SyncResult {
  registered: number;
  skipped: number;
  failed: number;
  errors: string[];
}

interface OrthancStudyPreview {
  orthancId: string;
  patientName: string | null;
  patientId: string | null;
  studyDate: string | null;
  description: string | null;
  modality: string | null;
  alreadyImported: boolean;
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
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);

  readonly permMatrix = PERM_MATRIX;

  readonly users = signal<UserSummary[]>([]);
  readonly loading = signal(false);
  readonly busyUserId = signal<string | null>(null);
  readonly syncing = signal(false);

  // ── Users table state (client-side) ────────────────────────────────────────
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
        case 'email':
          cmp = a.email.localeCompare(b.email);
          break;
        case 'status':
          cmp = Number(b.active) - Number(a.active);
          break;
        case 'createdAt':
          cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
        default:
          cmp = a.username.localeCompare(b.username);
      }
      return cmp * dir;
    });
  });

  readonly userRows = computed(() => {
    const start = this.userPageIndex() * this.userPageSize();
    return this.sortedUsers().slice(start, start + this.userPageSize());
  });

  // ── PACS ───────────────────────────────────────────────────────────────────

  ngOnInit(): void {
    this.loadUsers();
  }

  loadUsers(): void {
    this.loading.set(true);
    this.userService.listUsers().subscribe({
      next: (list) => {
        this.users.set(list);
        this.clampUserPage();
        this.loading.set(false);
      },
      error: () => {
        this.snackBar.open('Failed to load users from database', 'Dismiss', { panelClass: 'snack-error' });
        this.loading.set(false);
      },
    });
  }

  // ── Users table events ─────────────────────────────────────────────────────
  onUserSearch(value: string): void {
    this.userSearch.set(value);
    this.userPageIndex.set(0);
  }

  onUserFilter(value: UserFilter): void {
    this.userFilter.set(value);
    this.userPageIndex.set(0);
  }

  onUserSort(sort: Sort): void {
    this.userSort.set(sort);
  }

  onUserPage(event: PageEvent): void {
    this.userPageIndex.set(event.pageIndex);
    this.userPageSize.set(event.pageSize);
  }

  private clampUserPage(): void {
    const last = Math.max(0, Math.ceil(this.filteredUsers().length / this.userPageSize()) - 1);
    if (this.userPageIndex() > last) this.userPageIndex.set(last);
  }

  userRowNumber(i: number): number {
    return this.userPageIndex() * this.userPageSize() + i + 1;
  }

  initials(username: string): string {
    return username.substring(0, 2).toUpperCase();
  }

  roleClass(role: string): string {
    switch (role) {
      case 'ADMIN': return 'role-admin';
      case 'RADIOLOGIST': return 'role-radiologist';
      case 'TECHNICIAN': return 'role-technician';
      case 'ML_ENGINEER': return 'role-ml';
      default: return 'role-other';
    }
  }

  // ── User actions ───────────────────────────────────────────────────────────
  openCreateUserDialog(): void {
    this.dialog.open(AddUserDialogComponent, { width: '480px' })
      .afterClosed().subscribe((user: UserSummary | undefined) => {
        if (user) {
          this.users.update((list) => [...list, user]);
          this.clampUserPage();
        }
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
    if (!confirm(`${action.charAt(0).toUpperCase() + action.slice(1)} user "${user.username}"?`))
      return;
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
  }

  openPacsImportDialog(): void {
    this.dialog.open(PacsImportDialogComponent, { width: '900px', maxWidth: '95vw' });
  }

  syncFromPacs(): void {
    this.syncing.set(true);
    this.http.post<SyncResult>('/api/v1/admin/pacs/sync', null).subscribe({
      next: (result) => {
        this.syncing.set(false);
        this.openSyncResultDialog(result, 'sync');
      },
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

  trackById(_: number, u: UserSummary): string {
    return u.id;
  }
}
