import {
  Component, OnInit, inject, signal, computed, ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { switchMap, catchError, of, EMPTY } from 'rxjs';

import { RouterLink } from '@angular/router';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Clipboard } from '@angular/cdk/clipboard';

import { DicomMetaService } from './dicom-meta.service';
import { StudyService } from '../../core/services/study.service';
import { SeriesMeta, DicomSection, DicomTag } from './dicom-meta.model';
import { StudyDetail } from '../../core/models/study.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

@Component({
    selector: 'app-dicom-tags',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        CommonModule, FormsModule, RouterLink,
        MatToolbarModule, MatProgressBarModule, MatButtonModule, MatIconModule,
        MatProgressSpinnerModule, MatTooltipModule, StatusBadgeComponent,
    ],
    templateUrl: './dicom-tags.component.html',
    styleUrl: './dicom-tags.component.scss'
})
export class DicomTagsComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly studyService = inject(StudyService);
  private readonly metaService = inject(DicomMetaService);
  private readonly snackBar = inject(MatSnackBar);
  // CDK Clipboard also works over plain HTTP (navigator.clipboard needs HTTPS or localhost).
  private readonly clipboard = inject(Clipboard);

  // ── State ──────────────────────────────────────────────────────────────────
  readonly studyId = signal<string>('');
  readonly study = signal<StudyDetail | null>(null);
  readonly seriesList = signal<SeriesMeta[]>([]);
  readonly activeSeries = signal<SeriesMeta | null>(null);
  readonly sections = signal<DicomSection[]>([]);

  readonly loadingStudy = signal(true);
  readonly loadingSeries = signal(true);
  readonly loadingTags = signal(false);
  readonly seriesError = signal(false);
  readonly tagsError = signal(false);

  readonly searchQuery = signal('');
  readonly copiedTag = signal<string | null>(null);
  readonly noMetadata = signal(false);

  // ── Filtered sections ─────────────────────────────────────────────────────
  readonly filteredSections = computed<DicomSection[]>(() => {
    const q = this.searchQuery().toLowerCase().trim();
    if (!q) return this.sections();

    return this.sections()
      .map((sec) => ({
        ...sec,
        tags: sec.tags.filter(
          (t) =>
            t.keyword.toLowerCase().includes(q) ||
            t.display.includes(q) ||
            t.value.toLowerCase().includes(q),
        ),
      }))
      .filter((sec) => sec.tags.length > 0);
  });

  readonly totalTagCount = computed(() =>
    this.sections().reduce((n, s) => n + s.tags.length, 0),
  );

  readonly matchCount = computed(() =>
    this.filteredSections().reduce((n, s) => n + s.tags.length, 0),
  );

  readonly initials = computed(() => {
    const parts = (this.study()?.patientName || '').replace(/\^/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  });

  readonly allCollapsed = computed(() =>
    this.sections().length > 0 && this.sections().every((s) => s.collapsed));

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  ngOnInit(): void {
    const studyId = this.route.snapshot.paramMap.get('studyId')!;
    this.studyId.set(studyId);

    this.studyService.getStudy(studyId).pipe(
      catchError(() => { this.loadingStudy.set(false); return EMPTY; }),
    ).subscribe((study) => {
      this.study.set(study);
      this.loadingStudy.set(false);
      this.loadSeriesList(studyId);
    });
  }

  private loadSeriesList(studyId: string): void {
    this.loadingSeries.set(true);
    this.seriesError.set(false);

    this.metaService.getSeries(studyId).pipe(
      catchError(() => {
        this.seriesError.set(true);
        this.loadingSeries.set(false);
        return of([]);
      }),
    ).subscribe((list) => {
      this.seriesList.set(list);
      this.loadingSeries.set(false);
      if (list.length) this.selectSeries(list[0]);
    });
  }

  selectSeries(series: SeriesMeta): void {
    this.activeSeries.set(series);
    this.loadTags(series);
  }

  private loadTags(series: SeriesMeta): void {
    const study = this.study();
    if (!series.hasMetadata || !study?.studyInstanceUid || !series.firstSopInstanceUid) {
      this.sections.set([]);
      this.loadingTags.set(false);
      this.tagsError.set(false);
      this.noMetadata.set(!series.hasMetadata);
      return;
    }
    this.noMetadata.set(false);

    this.loadingTags.set(true);
    this.tagsError.set(false);
    this.sections.set([]);

    this.metaService
      .getInstanceTags(study.studyInstanceUid, series.seriesInstanceUid, series.firstSopInstanceUid)
      .pipe(
        catchError(() => {
          this.tagsError.set(true);
          this.loadingTags.set(false);
          return of([]);
        }),
      )
      .subscribe((secs) => {
        this.sections.set(secs);
        this.loadingTags.set(false);
      });
  }

  // ── Interactions ───────────────────────────────────────────────────────────

  toggleSection(sectionName: string): void {
    this.sections.update((secs) =>
      secs.map((s) =>
        s.name === sectionName ? { ...s, collapsed: !s.collapsed } : s,
      ),
    );
  }

  setAllCollapsed(collapsed: boolean): void {
    this.sections.update((secs) => secs.map((s) => ({ ...s, collapsed })));
  }

  copyTag(tag: DicomTag): void {
    const text = `${tag.display}  ${tag.keyword}: ${tag.value}`;
    if (this.clipboard.copy(text)) {
      this.copiedTag.set(tag.tag);
      setTimeout(() => this.copiedTag.set(null), 1500);
    } else {
      this.snackBar.open('Copy failed: the browser blocked the clipboard', 'OK');
    }
  }

  copyAllTags(): void {
    const lines = this.filteredSections().flatMap((sec) => [
      `── ${sec.name} ──`,
      ...sec.tags.map((t) => `${t.display}  ${t.keyword.padEnd(40)} ${t.value}`),
    ]);
    if (this.clipboard.copy(lines.join('\n'))) {
      this.snackBar.open('All tags copied to clipboard', 'OK', { panelClass: 'snack-success' });
    } else {
      this.snackBar.open('Copy failed: the browser blocked the clipboard', 'OK');
    }
  }

  goBack(): void {
    this.router.navigate(['/worklist']);
  }

  openViewer(): void {
    const study = this.study();
    if (study) this.router.navigate(['/viewer', study.id]);
  }

  trackBySection(_: number, s: DicomSection): string { return s.name; }
  trackByTag(_: number, t: DicomTag): string { return t.tag; }
  trackBySeries(_: number, s: SeriesMeta): string { return s.seriesInstanceUid; }
}
