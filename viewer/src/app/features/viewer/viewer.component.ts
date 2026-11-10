import {
  Component,
  OnInit,
  OnDestroy,
  inject,
  signal,
  computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { interval, Subscription, switchMap, of, catchError } from 'rxjs';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { StudyService } from '../../core/services/study.service';
import { AnalysisService } from '../../core/services/analysis.service';
import { AuthService } from '../../core/auth/auth.service';
import { StudyDetail } from '../../core/models/study.model';
import { AnalysisJob, SuggestedRegion } from '../../core/models/analysis.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

const POLL_INTERVAL_MS = 10_000;
const IN_FLIGHT_STATUSES = new Set(['QUEUED', 'RUNNING']);

@Component({
  selector: 'app-viewer',
  standalone: true,
  imports: [CommonModule, StatusBadgeComponent],
  templateUrl: './viewer.component.html',
  styleUrl: './viewer.component.scss',
})
export class ViewerComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly studyService = inject(StudyService);
  private readonly analysisService = inject(AnalysisService);
  private readonly auth = inject(AuthService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly studyId = signal<string>('');
  readonly study = signal<StudyDetail | null>(null);
  readonly job = signal<AnalysisJob | null>(null);
  readonly regions = signal<SuggestedRegion[]>([]);

  readonly loading = signal(true);
  readonly triggeringAnalysis = signal(false);
  readonly error = signal<string | null>(null);

  readonly ohifUrl = computed<SafeResourceUrl | null>(() => {
    const s = this.study();
    if (!s?.studyInstanceUid) return null;
    this.auth.storeTokenForViewer();
    const raw = `/ohif/viewer?StudyInstanceUIDs=${encodeURIComponent(s.studyInstanceUid)}`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(raw);
  });

  readonly isAnalysisInFlight = computed(() => {
    const j = this.job();
    return j != null && IN_FLIGHT_STATUSES.has(j.status);
  });

  readonly canTriggerAnalysis = computed(() => {
    const s = this.study();
    const j = this.job();
    return s?.status === 'IN_REVIEW' && (j == null || (!IN_FLIGHT_STATUSES.has(j.status)));
  });

  readonly pendingRegionCount = computed(() =>
    this.regions().filter(r => r.reviewStatus === 'PENDING').length
  );

  private pollSub?: Subscription;

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('studyId') ?? '';
    this.studyId.set(id);
    this.loadStudy(id);
    this.loadJob(id);
  }

  ngOnDestroy(): void {
    this.pollSub?.unsubscribe();
    this.auth.clearViewerToken();
  }

  private loadStudy(id: string): void {
    this.studyService.getStudy(id).subscribe({
      next: (s) => { this.study.set(s); this.loading.set(false); },
      error: () => { this.error.set('Could not load study.'); this.loading.set(false); },
    });
  }

  private loadJob(id: string): void {
    this.analysisService.getLatestJob(id).pipe(
      catchError(err => err.status === 404 ? of(null) : of(null))
    ).subscribe(j => {
      this.job.set(j);
      if (j != null) {
        this.loadRegions(j.id);
        if (IN_FLIGHT_STATUSES.has(j.status)) {
          this.startPolling();
        }
      }
    });
  }

  private loadRegions(jobId: string): void {
    this.analysisService.getRegions(this.studyId(), jobId).pipe(
      catchError(() => of([]))
    ).subscribe(r => this.regions.set(r));
  }

  private startPolling(): void {
    this.pollSub?.unsubscribe();
    this.pollSub = interval(POLL_INTERVAL_MS).pipe(
      switchMap(() => this.analysisService.getLatestJob(this.studyId()).pipe(
        catchError(() => of(null))
      ))
    ).subscribe(j => {
      if (j == null) return;
      this.job.set(j);
      if (j.status === 'DONE') {
        this.loadRegions(j.id);
        this.stopPolling();
        // Refresh study to get updated status
        this.loadStudy(this.studyId());
      } else if (j.status === 'FAILED') {
        this.stopPolling();
        this.loadStudy(this.studyId());
      }
    });
  }

  private stopPolling(): void {
    this.pollSub?.unsubscribe();
    this.pollSub = undefined;
  }

  triggerAnalysis(): void {
    if (!this.canTriggerAnalysis()) return;
    this.triggeringAnalysis.set(true);
    this.error.set(null);
    this.analysisService.triggerAnalysis(this.studyId()).subscribe({
      next: (j) => {
        this.job.set(j);
        this.triggeringAnalysis.set(false);
        this.startPolling();
        this.loadStudy(this.studyId());
      },
      error: (err) => {
        this.error.set(err.error?.error ?? 'Failed to trigger analysis.');
        this.triggeringAnalysis.set(false);
      },
    });
  }

  reviewRegion(regionId: string, decision: 'ACCEPTED' | 'REJECTED'): void {
    this.analysisService.reviewRegion(regionId, decision).pipe(
      catchError(err => {
        this.error.set(err.error?.error ?? 'Failed to review region.');
        return of(null);
      })
    ).subscribe(updated => {
      if (updated) {
        this.regions.update(list => list.map(r => r.id === updated.id ? updated : r));
      }
    });
  }

  back(): void {
    this.router.navigate(['/report', this.studyId()]);
  }

  formatConfidence(c: number): string {
    return (c * 100).toFixed(1) + '%';
  }
}
