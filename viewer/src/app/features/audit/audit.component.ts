import { Component, signal, OnInit, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder } from '@angular/forms';
import { HttpClient, HttpParams } from '@angular/common/http';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';

interface AuditLogDto {
  id: number;
  userId: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: string;
  ipAddress: string | null;
  createdAt: string;
  /** What else the action involved, for example the destination node of a send. */
  details: Record<string, string> | null;
}

interface PageResponse<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
}

@Component({
    selector: 'app-audit',
    imports: [
        CommonModule,
        ReactiveFormsModule,
        MatInputModule,
        MatFormFieldModule,
        MatIconModule,
        MatButtonModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        MatToolbarModule,
        MatProgressBarModule,
        MatSortModule,
        MatPaginatorModule,
    ],
    templateUrl: './audit.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './audit.component.scss'
})
export class AuditComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly snackBar = inject(MatSnackBar);

  readonly filters = this.fb.group({
    userId: [''],
    action: [''],
    resourceType: [''],
    dateFrom: [''],
    dateTo: [''],
  });

  readonly entries = signal<AuditLogDto[]>([]);
  readonly totalElements = signal(0);
  readonly currentPage = signal(0);
  readonly totalPages = signal(0);
  readonly loading = signal(false);
  readonly pageSize = signal(50);
  readonly pageSizeOptions = [25, 50, 100];
  /** Server-side sort; only the timestamp is sortable. */
  readonly sortDir = signal<'asc' | 'desc'>('desc');
  readonly showFilters = signal(true);
  readonly exporting = signal(false);

  readonly activeFilterCount = () =>
    Object.values(this.filters.value).filter((v) => typeof v === 'string' && v.trim() !== '').length;

  ngOnInit(): void {
    this.load(0);
  }

  search(): void {
    this.load(0);
  }

  reset(): void {
    this.filters.reset({
      userId: '',
      action: '',
      resourceType: '',
      dateFrom: '',
      dateTo: '',
    });
    this.load(0);
  }

  goToPage(page: number): void {
    if (page >= 0 && page < this.totalPages()) {
      this.load(page);
    }
  }

  onPage(event: PageEvent): void {
    if (event.pageSize !== this.pageSize()) {
      this.pageSize.set(event.pageSize);
      this.load(0);
    } else {
      this.load(event.pageIndex);
    }
  }

  onSort(sort: Sort): void {
    this.sortDir.set(sort.direction === 'asc' ? 'asc' : 'desc');
    this.load(0);
  }

  refresh(): void {
    this.load(this.currentPage());
  }

  /** Colour group for an action name. */
  actionClass(action: string): string {
    const a = action.toUpperCase();
    if (a.includes('LOGIN') || a.includes('LOGOUT') || a.includes('AUTH') || a.includes('PASSWORD')) return 'act-auth';
    if (a.includes('DELETE') || a.includes('REMOVE') || a.includes('RETIRE')) return 'act-delete';
    if (a.includes('CREATE') || a.includes('UPLOAD') || a.includes('IMPORT') || a.includes('SYNC') || a.includes('REGISTER')) return 'act-create';
    if (a.includes('UPDATE') || a.includes('EDIT') || a.includes('SIGN') || a.includes('APPROVE') || a.includes('ASSIGN')) return 'act-update';
    if (a.includes('VIEW') || a.includes('READ') || a.includes('GET') || a.includes('ACCESS')) return 'act-view';
    return 'act-other';
  }

  outcomeClass(outcome: string): string {
    const o = outcome.toUpperCase();
    if (o === 'SUCCESS') return 'pill-green';
    if (o === 'FAILURE' || o === 'ERROR') return 'pill-red';
    if (o === 'DENIED' || o === 'FORBIDDEN') return 'pill-orange';
    return 'pill-grey';
  }

  /** Downloads the entries matching the current filters as CSV (max 100 000 rows, newest first). */
  exportCsv(): void {
    this.exporting.set(true);
    this.http
      .get('/api/v1/admin/audit/export', { params: this.filterParams(), responseType: 'blob' })
      .subscribe({
        next: (blob) => {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
          this.exporting.set(false);
        },
        error: () => {
          this.snackBar.open('Audit export failed', 'Dismiss', { panelClass: 'snack-error' });
          this.exporting.set(false);
        },
      });
  }

  /** Filter form → query parameters shared by the list and the CSV export. */
  private filterParams(): HttpParams {
    const v = this.filters.value;
    let params = new HttpParams();
    if (v.userId?.trim()) params = params.set('userId', v.userId.trim());
    if (v.action?.trim()) params = params.set('action', v.action.trim());
    if (v.resourceType?.trim()) params = params.set('resourceType', v.resourceType.trim());
    if (v.dateFrom) params = params.set('from', new Date(v.dateFrom).toISOString());
    if (v.dateTo) params = params.set('to', new Date(v.dateTo + 'T23:59:59').toISOString());
    return params;
  }

  private load(page: number): void {
    this.loading.set(true);
    const params = this.filterParams()
      .set('page', page)
      .set('size', this.pageSize())
      .set('sort', `createdAt,${this.sortDir()}`);

    this.http
      .get<PageResponse<AuditLogDto>>('/api/v1/admin/audit', { params })
      .subscribe({
        next: (res) => {
          this.entries.set(res.content);
          this.totalElements.set(res.totalElements);
          this.currentPage.set(res.number);
          this.totalPages.set(res.totalPages);
          this.loading.set(false);
        },
        error: () => {
          this.snackBar.open('Failed to query audit logs', 'Dismiss', { panelClass: 'snack-error' });
          this.loading.set(false);
        },
      });
  }
}
