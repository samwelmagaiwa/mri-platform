import { Component, signal, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder } from '@angular/forms';
import { HttpClient, HttpParams } from '@angular/common/http';
import {
  NbCardModule,
  NbInputModule,
  NbFormFieldModule,
  NbIconModule,
  NbButtonModule,
  NbSpinnerModule,
  NbBadgeModule,
  NbToastrService,
  NbTooltipModule,
} from '@nebular/theme';

interface AuditLogDto {
  id: number;
  userId: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: string;
  ipAddress: string | null;
  createdAt: string;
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
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    NbCardModule,
    NbInputModule,
    NbFormFieldModule,
    NbIconModule,
    NbButtonModule,
    NbSpinnerModule,
    NbBadgeModule,
    NbTooltipModule,
  ],
  templateUrl: './audit.component.html',
  styleUrl: './audit.component.scss',
})
export class AuditComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly toastr = inject(NbToastrService);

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
  readonly pageSize = 50;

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

  private load(page: number): void {
    this.loading.set(true);
    const v = this.filters.value;
    let params = new HttpParams()
      .set('page', page)
      .set('size', this.pageSize)
      .set('sort', 'createdAt,desc');

    if (v.userId?.trim()) params = params.set('userId', v.userId.trim());
    if (v.action?.trim()) params = params.set('action', v.action.trim());
    if (v.resourceType?.trim()) params = params.set('resourceType', v.resourceType.trim());
    if (v.dateFrom) params = params.set('from', new Date(v.dateFrom).toISOString());
    if (v.dateTo) params = params.set('to', new Date(v.dateTo + 'T23:59:59').toISOString());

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
          this.toastr.danger('Failed to query audit logs', 'Audit Error');
          this.loading.set(false);
        },
      });
  }
}
