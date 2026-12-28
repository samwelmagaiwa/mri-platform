import {
  Component,
  OnInit,
  computed,
  inject,
  signal,
  ChangeDetectionStrategy
} from '@angular/core';
import { CommonModule } from '@angular/common';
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
import { AnalysisService } from '../../core/services/analysis.service';
import { AuthService } from '../../core/auth/auth.service';
import { hasAccess } from '../../core/auth/feature-access';
import { ModelStatus, ModelVersion } from '../../core/models/analysis.model';
import { AiModelSwitchesComponent } from './ai-model-switches.component';
import { RegisterModelDialogComponent } from './register-model-dialog.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';

type StatusFilter = 'ALL' | ModelStatus;
type SortKey = 'name' | 'version' | 'status' | 'createdAt';

/** Lifecycle order used when sorting by status. */
const STATUS_ORDER: Record<ModelStatus, number> = { APPROVED: 0, CANDIDATE: 1, RETIRED: 2 };

@Component({
    selector: 'app-model-versions',
    imports: [
        CommonModule,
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
    templateUrl: './model-versions.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './model-versions.component.scss'
})
export class ModelVersionsComponent implements OnInit {
  private readonly service = inject(AnalysisService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly auth = inject(AuthService);

  /** Register, approve, retire and reinstate (API: ModelVersionController). */
  readonly canManage = computed(() => hasAccess(this.auth.currentUser()?.roles, 'ai_model_management'));

  readonly models = signal<ModelVersion[]>([]);
  readonly loading = signal(false);
  readonly busyId = signal<string | null>(null);

  // ── Table state (client-side: the registry is small) ─────────────────────
  readonly search = signal('');
  readonly statusFilter = signal<StatusFilter>('ALL');
  readonly sort = signal<Sort>({ active: 'createdAt', direction: 'desc' });
  readonly pageIndex = signal(0);
  readonly pageSize = signal(10);
  readonly pageSizeOptions = [5, 10, 25, 50];

  readonly counts = computed(() => {
    const list = this.models();
    return {
      ALL: list.length,
      CANDIDATE: list.filter((m) => m.status === 'CANDIDATE').length,
      APPROVED: list.filter((m) => m.status === 'APPROVED').length,
      RETIRED: list.filter((m) => m.status === 'RETIRED').length,
    };
  });

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const status = this.statusFilter();
    return this.models().filter((m) => {
      if (status !== 'ALL' && m.status !== status) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.version.toLowerCase().includes(q) ||
        (m.description ?? '').toLowerCase().includes(q)
      );
    });
  });

  readonly sorted = computed(() => {
    const { active, direction } = this.sort();
    const rows = [...this.filtered()];
    if (!active || !direction) return rows;
    const dir = direction === 'asc' ? 1 : -1;
    const key = active as SortKey;
    return rows.sort((a, b) => {
      let cmp: number;
      switch (key) {
        case 'status':
          cmp = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
          break;
        case 'createdAt':
          cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
        case 'version':
          cmp = a.version.localeCompare(b.version, undefined, { numeric: true });
          break;
        default:
          cmp = a.name.localeCompare(b.name);
      }
      return cmp * dir;
    });
  });

  readonly rows = computed(() => {
    const start = this.pageIndex() * this.pageSize();
    return this.sorted().slice(start, start + this.pageSize());
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.service.listModelVersions().subscribe({
      next: (list) => {
        this.models.set(list);
        this.clampPage();
        this.loading.set(false);
      },
      error: () => {
        this.snackBar.open('Failed to load model versions', 'Dismiss', { panelClass: 'snack-error' });
        this.loading.set(false);
      },
    });
  }

  // ── Table events ─────────────────────────────────────────────────────────
  onSearch(value: string): void {
    this.search.set(value);
    this.pageIndex.set(0);
  }

  clearSearch(): void {
    this.onSearch('');
  }

  onStatusFilter(value: StatusFilter): void {
    this.statusFilter.set(value);
    this.pageIndex.set(0);
  }

  onSort(sort: Sort): void {
    this.sort.set(sort);
  }

  onPage(event: PageEvent): void {
    this.pageIndex.set(event.pageIndex);
    this.pageSize.set(event.pageSize);
  }

  private clampPage(): void {
    const lastPage = Math.max(0, Math.ceil(this.filtered().length / this.pageSize()) - 1);
    if (this.pageIndex() > lastPage) this.pageIndex.set(lastPage);
  }

  /** Row number across pages (1-based). */
  rowNumber(i: number): number {
    return this.pageIndex() * this.pageSize() + i + 1;
  }

  // ── Registry actions ─────────────────────────────────────────────────────
  /** Administrator on/off switches for each AI model, as a pop-up card. */
  openSwitchesDialog(): void {
    this.dialog.open(AiModelSwitchesComponent, {
      width: '960px',
      maxWidth: 'calc(100vw - 32px)',
      autoFocus: false,
      ariaLabel: 'AI models on / off',
    });
  }

  openRegisterDialog(): void {
    this.dialog.open(RegisterModelDialogComponent, { width: '480px' })
      .afterClosed().subscribe((ok) => { if (ok) this.load(); });
  }

  approve(id: string): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: 'Approve this model for clinical inference? Only APPROVED models can be used in analysis.' },
      width: '440px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.busyId.set(id);
      this.service.updateModelStatus(id, 'APPROVED').subscribe({
        next: () => {
          this.busyId.set(null);
          this.snackBar.open('Model status updated to APPROVED', 'OK', { panelClass: 'snack-success' });
          this.load();
        },
        error: (err) => {
          this.busyId.set(null);
          this.snackBar.open(err.error?.error ?? 'Failed to approve model', 'Dismiss', { panelClass: 'snack-error' });
        },
      });
    });
  }

  retire(id: string): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: 'Retire this model? It will no longer be available for inference.', danger: true },
      width: '400px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.busyId.set(id);
      this.service.updateModelStatus(id, 'RETIRED').subscribe({
        next: () => {
          this.busyId.set(null);
          this.snackBar.open('Model has been retired', 'OK');
          this.load();
        },
        error: (err) => {
          this.busyId.set(null);
          this.snackBar.open(err.error?.error ?? 'Failed to retire model', 'Dismiss', { panelClass: 'snack-error' });
        },
      });
    });
  }

  reinstate(id: string): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: 'Reinstate this model as a Candidate?\n\nIt will NOT run yet — approve it afterwards to use it for analysis again.' },
      width: '440px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.busyId.set(id);
      this.service.updateModelStatus(id, 'CANDIDATE').subscribe({
        next: () => {
          this.busyId.set(null);
          this.snackBar.open('Model reinstated as Candidate — approve it to use it again', 'OK',
            { duration: 5000 });
          this.load();
        },
        error: (err) => {
          this.busyId.set(null);
          this.snackBar.open(err.error?.error ?? err.error?.message ?? 'Failed to reinstate model', 'Dismiss',
            { panelClass: 'snack-error' });
        },
      });
    });
  }

  pillClass(status: ModelStatus): string {
    return status === 'APPROVED' ? 'pill-green' : status === 'CANDIDATE' ? 'pill-orange' : 'pill-grey';
  }

  trackById(_: number, m: ModelVersion): string {
    return m.id;
  }
}
