import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatChipsModule } from '@angular/material/chips';
import { MatDividerModule } from '@angular/material/divider';
import { MatTableModule } from '@angular/material/table';
import { UserService } from '../../core/services/user.service';
import { UserSummary } from '../../core/models/user.model';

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

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatCardModule,
    MatInputModule,
    MatFormFieldModule,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    MatSelectModule,
    MatChipsModule,
    MatDividerModule,
    MatTableModule,
  ],
  templateUrl: './admin.component.html',
  styleUrl: './admin.component.scss',
})
export class AdminComponent implements OnInit {
  private readonly userService = inject(UserService);
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly snackBar = inject(MatSnackBar);

  readonly users = signal<UserSummary[]>([]);
  readonly loading = signal(false);
  readonly showCreateForm = signal(false);
  readonly creating = signal(false);
  readonly syncing = signal(false);
  readonly syncResult = signal<SyncResult | null>(null);

  // ── PACS Search ────────────────────────────────────────────────────────────
  readonly searchQuery = signal('');
  readonly searching = signal(false);
  readonly searchResults = signal<OrthancStudyPreview[]>([]);
  readonly selectedIds = signal<Set<string>>(new Set());
  readonly importing = signal(false);

  readonly availableRoles = ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN', 'REFERRING_CLINICIAN'];

  readonly createForm = this.fb.nonNullable.group({
    username: ['', [Validators.required, Validators.maxLength(50)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(255)]],
    password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(100)]],
    roles: [['RADIOLOGIST'] as string[]],
  });

  ngOnInit(): void {
    this.loadUsers();
  }

  loadUsers(): void {
    this.loading.set(true);
    this.userService.listUsers().subscribe({
      next: (list) => {
        this.users.set(list);
        this.loading.set(false);
      },
      error: () => {
        this.snackBar.open('Failed to load users from database', 'Dismiss', { panelClass: 'snack-error' });
        this.loading.set(false);
      },
    });
  }

  createUser(): void {
    if (this.createForm.invalid) return;
    this.creating.set(true);
    const { username, email, password, roles } = this.createForm.getRawValue();
    this.userService.createUser({ username, email, password, roles }).subscribe({
      next: (user) => {
        this.users.update((list) => [...list, user]);
        this.creating.set(false);
        this.showCreateForm.set(false);
        this.createForm.reset({ roles: ['RADIOLOGIST'] });
        this.snackBar.open(`User "${user.username}" created successfully`, 'OK', { panelClass: 'snack-success' });
      },
      error: (err) => {
        this.snackBar.open(err.error?.error ?? 'Failed to create user', 'Dismiss', { panelClass: 'snack-error' });
        this.creating.set(false);
      },
    });
  }

  toggleActive(user: UserSummary): void {
    const action = user.active ? 'deactivate' : 'activate';
    if (!confirm(`${action.charAt(0).toUpperCase() + action.slice(1)} user "${user.username}"?`))
      return;
    this.userService.updateUser(user.id, { active: !user.active }).subscribe({
      next: (updated) => {
        this.users.update((list) => list.map((u) => (u.id === updated.id ? updated : u)));
        this.snackBar.open(`User "${updated.username}" ${updated.active ? 'activated' : 'deactivated'}`, 'OK', { panelClass: 'snack-success' });
      },
      error: (err) => {
        this.snackBar.open(err.error?.error ?? 'Failed to update user', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  toggleRole(role: string): void {
    const current = this.createForm.value.roles ?? [];
    const updated = current.includes(role)
      ? current.filter((r) => r !== role)
      : [...current, role];
    this.createForm.patchValue({ roles: updated });
  }

  isRoleSelected(role: string): boolean {
    return (this.createForm.value.roles ?? []).includes(role);
  }

  formatDate(dateStr: string): string {
    return new Date(dateStr).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  formatDicomDate(dicomDate: string): string {
    if (!dicomDate || dicomDate.length !== 8) return dicomDate;
    return `${dicomDate.substring(6, 8)}/${dicomDate.substring(4, 6)}/${dicomDate.substring(0, 4)}`;
  }

  searchPacs(): void {
    this.searching.set(true);
    this.searchResults.set([]);
    this.selectedIds.set(new Set());
    const q = this.searchQuery();
    this.http.get<OrthancStudyPreview[]>(`/api/v1/admin/pacs/search${q ? '?q=' + encodeURIComponent(q) : ''}`).subscribe({
      next: (results) => {
        this.searchResults.set(results);
        this.searching.set(false);
        if (results.length === 0) {
          this.snackBar.open('No studies found matching that patient name.', 'OK');
        }
      },
      error: () => {
        this.searching.set(false);
        this.snackBar.open('Could not reach Orthanc PACS.', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  toggleSelect(orthancId: string): void {
    this.selectedIds.update(set => {
      const next = new Set(set);
      next.has(orthancId) ? next.delete(orthancId) : next.add(orthancId);
      return next;
    });
  }

  toggleSelectAll(): void {
    const importable = this.searchResults().filter(s => !s.alreadyImported).map(s => s.orthancId);
    const allSelected = importable.every(id => this.selectedIds().has(id));
    this.selectedIds.set(allSelected ? new Set() : new Set(importable));
  }

  isSelected(orthancId: string): boolean {
    return this.selectedIds().has(orthancId);
  }

  get allNewSelected(): boolean {
    const importable = this.searchResults().filter(s => !s.alreadyImported).map(s => s.orthancId);
    return importable.length > 0 && importable.every(id => this.selectedIds().has(id));
  }

  importSelected(): void {
    const ids = Array.from(this.selectedIds());
    if (!ids.length) return;
    this.importing.set(true);
    this.syncResult.set(null);
    this.http.post<SyncResult>('/api/v1/admin/pacs/sync/selected', { orthancIds: ids }).subscribe({
      next: (result) => {
        this.syncResult.set(result);
        this.importing.set(false);
        this.selectedIds.set(new Set());
        // mark imported studies in the results list
        this.searchResults.update(list =>
          list.map(s => ids.includes(s.orthancId) ? { ...s, alreadyImported: true } : s)
        );
        this.snackBar.open(`${result.registered} study records imported from PACS`, 'OK', { panelClass: 'snack-success' });
      },
      error: () => {
        this.importing.set(false);
        this.snackBar.open('Import failed. Check API logs.', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  syncFromPacs(): void {
    this.syncing.set(true);
    this.syncResult.set(null);
    this.http.post<SyncResult>('/api/v1/admin/pacs/sync', null).subscribe({
      next: (result) => {
        this.syncResult.set(result);
        this.syncing.set(false);
        if (result.registered > 0) {
          this.snackBar.open(`${result.registered} new study records imported from PACS`, 'OK', { panelClass: 'snack-success' });
        } else if (result.failed > 0) {
          this.snackBar.open(`${result.failed} studies could not be imported. See details below.`, 'Dismiss', { panelClass: 'snack-error' });
        } else {
          this.snackBar.open('All PACS studies are already in the database.', 'OK');
        }
      },
      error: () => {
        this.syncing.set(false);
        this.snackBar.open('Could not reach Orthanc PACS. Is the service running?', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  trackById(_: number, u: UserSummary): string {
    return u.id;
  }
}
