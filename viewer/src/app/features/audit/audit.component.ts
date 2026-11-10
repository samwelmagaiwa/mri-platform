import { Component, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder } from '@angular/forms';
import { HttpClient, HttpParams } from '@angular/common/http';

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
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './audit.component.html',
  styleUrl: './audit.component.scss',
})
export class AuditComponent implements OnInit {
  filters = this.fb.group({
    userId: [''],
    action: [''],
    resourceType: [''],
    dateFrom: [''],
    dateTo: [''],
  });

  entries = signal<AuditLogDto[]>([]);
  totalElements = signal(0);
  currentPage = signal(0);
  totalPages = signal(0);
  loading = signal(false);
  pageSize = 50;

  constructor(
    private fb: FormBuilder,
    private http: HttpClient,
  ) {}

  ngOnInit(): void {
    this.load(0);
  }

  search(): void {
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
        error: () => this.loading.set(false),
      });
  }
}
