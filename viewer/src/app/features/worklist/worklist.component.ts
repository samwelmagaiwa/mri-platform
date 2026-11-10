import {
  Component,
  OnInit,
  OnDestroy,
  inject,
  signal,
  computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  debounceTime,
  distinctUntilChanged,
  Subject,
  takeUntil,
} from 'rxjs';
import { StudyService } from '../../core/services/study.service';
import { StudySummary, StudyStatus, StudyWorklist } from '../../core/models/study.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

@Component({
  selector: 'app-worklist',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, StatusBadgeComponent],
  templateUrl: './worklist.component.html',
  styleUrl: './worklist.component.scss',
})
export class WorklistComponent implements OnInit, OnDestroy {
  private readonly studyService = inject(StudyService);
  private readonly router = inject(Router);
  private readonly destroy$ = new Subject<void>();

  readonly searchCtrl = new FormControl('');
  readonly statusFilter = signal<string>('');
  readonly modalityFilter = signal<string>('');

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly worklist = signal<StudyWorklist | null>(null);

  readonly currentPage = signal(0);
  readonly pageSize = 25;

  readonly studies = computed(() => this.worklist()?.content ?? []);
  readonly totalPages = computed(() => this.worklist()?.totalPages ?? 0);
  readonly totalElements = computed(() => this.worklist()?.totalElements ?? 0);

  readonly statusOptions: { value: string; label: string }[] = [
    { value: '', label: 'All statuses' },
    { value: 'RECEIVED', label: 'Received' },
    { value: 'ASSIGNED', label: 'Assigned' },
    { value: 'IN_REVIEW', label: 'In Review' },
    { value: 'ANALYSIS_PENDING', label: 'AI Pending' },
    { value: 'PENDING_REVIEW', label: 'Pending Review' },
    { value: 'REPORTED', label: 'Reported' },
    { value: 'FAILED', label: 'Failed' },
  ];

  readonly modalityOptions: { value: string; label: string }[] = [
    { value: '', label: 'All modalities' },
    { value: 'MR', label: 'MRI' },
    { value: 'CT', label: 'CT' },
    { value: 'PT', label: 'PET' },
    { value: 'US', label: 'Ultrasound' },
  ];

  ngOnInit(): void {
    this.searchCtrl.valueChanges
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(() => {
        this.currentPage.set(0);
        this.load();
      });

    this.load();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);

    this.studyService
      .getWorklist({
        q: this.searchCtrl.value || undefined,
        status: this.statusFilter() || undefined,
        modality: this.modalityFilter() || undefined,
        page: this.currentPage(),
        size: this.pageSize,
        sort: 'receivedAt,desc',
      })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data) => {
          this.worklist.set(data);
          this.loading.set(false);
        },
        error: () => {
          this.error.set('Failed to load studies. Please try again.');
          this.loading.set(false);
        },
      });
  }

  onStatusChange(value: string): void {
    this.statusFilter.set(value);
    this.currentPage.set(0);
    this.load();
  }

  onModalityChange(value: string): void {
    this.modalityFilter.set(value);
    this.currentPage.set(0);
    this.load();
  }

  goToPage(page: number): void {
    this.currentPage.set(page);
    this.load();
  }

  openStudy(study: StudySummary): void {
    this.router.navigate(['/report', study.id]);
  }

  openViewer(study: StudySummary): void {
    this.router.navigate(['/viewer', study.id]);
  }

  trackById(_: number, s: StudySummary): string {
    return s.id;
  }

  formatDate(dateStr: string | null): string {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  pages(): number[] {
    return Array.from({ length: this.totalPages() }, (_, i) => i);
  }

  readonly Math = Math;
}
