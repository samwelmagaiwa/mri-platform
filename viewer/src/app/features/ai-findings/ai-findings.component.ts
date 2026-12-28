import { Component, DestroyRef, HostListener, OnDestroy, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSliderModule } from '@angular/material/slider';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { StudyService } from '../../core/services/study.service';
import { AnalysisService } from '../../core/services/analysis.service';
import { DicomWebTokenService } from '../../core/services/dicomweb-token.service';
import { AuthService } from '../../core/auth/auth.service';
import { hasAccess } from '../../core/auth/feature-access';
import { StudyDetail } from '../../core/models/study.model';
import { AnalysisJob, RegionReviewStatus, SuggestedRegion } from '../../core/models/analysis.model';
import { AiGeometry, parseGeometry } from '../report-editor/ai-report-draft';

/** One overlay slice and the original slice it was drawn on. */
interface SlicePair {
  overlaySop: string;
  sourceSop: string;
  sliceNo: number;          // 1-based position in the original series
  segments: number[];       // segment numbers visible on this slice
}

interface LegendItem {
  segmentNumber: number;
  name: string;
  color: string;
  isLesion: boolean;
}

type Geo = AiGeometry & Record<string, any>;

interface Finding {
  region: SuggestedRegion;
  geo: Geo;
}

/** All AI pictures for one analysed series (e.g. the chest-CT lung series). */
interface OverlaySet {
  overlaySeriesUid: string;
  sourceSeriesUid: string;
  segSeriesUid: string | null;
  title: string;
  /** Grey-level window the overlay was drawn with — the original is shown the same way. */
  window: { centre: number; width: number; name: string } | null;
  legend: LegendItem[];
  findings: Finding[];
  slices: SlicePair[];
}

type DicomJson = Record<string, { vr: string; Value?: any[] }>;

/** CT windows used by the inference service (overlay.py CT_WINDOWS). */
const CT_LUNG = { centre: -600, width: 1500, name: 'Lung window' };
const CT_SOFT = { centre: 40, width: 400, name: 'Soft-tissue window' };

@Component({
    selector: 'app-ai-findings',
    imports: [CommonModule, RouterLink, MatIconModule, MatButtonModule, MatSliderModule,
        MatProgressSpinnerModule, MatTooltipModule, MatToolbarModule, MatProgressBarModule],
    templateUrl: './ai-findings.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './ai-findings.component.scss'
})
export class AiFindingsComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly studies = inject(StudyService);
  private readonly analysis = inject(AnalysisService);
  private readonly slicerTokens = inject(DicomWebTokenService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);

  readonly canReview = this.auth.canReviewAi;
  readonly canEditReport = computed(() => hasAccess(this.auth.currentUser()?.roles, 'report_editor'));
  readonly canUseSlicer = this.auth.canUseSlicer;

  readonly studyId = signal('');
  readonly study = signal<StudyDetail | null>(null);
  readonly job = signal<AnalysisJob | null>(null);
  readonly sets = signal<OverlaySet[]>([]);
  readonly active = signal(0);
  readonly index = signal(0);
  readonly mode = signal<'side' | 'flick'>('side');
  readonly showOverlay = signal(true);          // overlay mode: findings on/off
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly images = signal<Record<string, string>>({});   // cache key → object URL
  readonly reviewing = signal<string | null>(null);        // region id being saved
  readonly launchingSlicer = signal(false);
  /** Why there is nothing to show (null when overlay images exist). */
  readonly emptyReason = signal<{ title: string; detail: string; action: string } | null>(null);

  readonly current = computed<OverlaySet | null>(() => this.sets()[this.active()] ?? null);
  readonly slice = computed(() => this.current()?.slices[this.index()] ?? null);
  readonly sliceCount = computed(() => this.current()?.slices.length ?? 0);
  readonly findings = computed(() => this.current()?.findings ?? []);
  readonly sliceNo = computed(() => this.slice()?.sliceNo ?? 0);

  /** Object URLs for the current slice (null until loaded). */
  readonly originalSrc = computed(() => {
    const s = this.slice(), set = this.current();
    return s && set ? this.images()[this.originalKey(set, s.sourceSop)] ?? null : null;
  });
  readonly overlaySrc = computed(() => this.images()[this.slice()?.overlaySop ?? ''] ?? null);

  /** Every finding across all analysed series (header summary). */
  readonly allFindings = computed(() => this.sets().flatMap(s => s.findings));
  readonly reviewedCount = computed(() =>
    this.allFindings().filter(f => f.region.reviewStatus !== 'PENDING').length);
  readonly acceptedCount = computed(() =>
    this.allFindings().filter(f => f.region.reviewStatus === 'ACCEPTED' || f.region.reviewStatus === 'EDITED').length);
  readonly rejectedCount = computed(() =>
    this.allFindings().filter(f => f.region.reviewStatus === 'REJECTED').length);
  readonly pendingCount = computed(() =>
    this.allFindings().filter(f => f.region.reviewStatus === 'PENDING').length);
  readonly reviewPercent = computed(() => {
    const n = this.allFindings().length;
    return n ? Math.round((this.reviewedCount() / n) * 100) : 0;
  });
  readonly modelNames = computed(() =>
    [...new Set(this.allFindings().map(f => f.geo['ai_function_name'] as string).filter(Boolean))]);

  /** Markers on the slice bar: where each finding appears (fraction 0–1 along the bar). */
  readonly markers = computed(() => {
    const set = this.current();
    const n = this.sliceCount();
    if (!set || n < 2) return [];
    return set.findings
      .filter(f => f.region.reviewStatus !== 'REJECTED')
      .map(f => {
        const hits = this.slicesOf(f);
        if (!hits.length) return null;
        const mid = hits[Math.floor(hits.length / 2)];
        return { id: f.region.id, color: this.colorOf(f), label: f.region.label,
                 left: (mid / (n - 1)) * 100, index: mid };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);
  });

  readonly patientInitials = computed(() => {
    const parts = (this.study()?.patientName || '').replace(/\^/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  });

  private readonly pending = new Set<string>();

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('studyId') ?? '';
    this.studyId.set(id);
    forkJoin({
      study: this.studies.getStudy(id),
      job: this.analysis.getLatestJob(id).pipe(catchError(() => of(null))),
    }).pipe(
      switchMap(({ study, job }) => {
        this.study.set(study);
        this.job.set(job);
        if (!job || job.status !== 'DONE') return of({ study, regions: [] as SuggestedRegion[] });
        return this.analysis.getRegions(id, job.id).pipe(map(regions => ({ study, regions })));
      }),
      switchMap(({ study, regions }) => {
        this.emptyReason.set(this.diagnose(regions));
        return this.buildSets(study, regions);
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: sets => {
        this.sets.set(sets);
        this.loading.set(false);
        this.selectSet(0);
      },
      error: () => {
        this.error.set('Could not load the AI findings for this study.');
        this.loading.set(false);
      },
    });
  }

  ngOnDestroy(): void {
    Object.values(this.images()).forEach(u => URL.revokeObjectURL(u));
  }

  // ── Loading ──────────────────────────────────────────────────────────────

  private buildSets(study: StudyDetail, regions: SuggestedRegion[]) {
    const groups = new Map<string, OverlaySet>();
    for (const region of regions) {
      const geo = parseGeometry(region) as Geo;
      const uid = geo['overlay_series_uid'];
      if (!uid) continue;
      if (!groups.has(uid)) {
        groups.set(uid, {
          overlaySeriesUid: uid,
          sourceSeriesUid: geo['source_series_uid'],
          segSeriesUid: geo['seg_series_uid'] ?? null,
          title: [geo.modality, geo.body_region].filter(Boolean).join(' · ') +
                 (geo.series?.length ? ` — ${geo.series[0]}` : ''),
          window: windowFor(geo),
          legend: (geo['legend'] ?? []).map((l: any) => ({
            segmentNumber: l.segment_number, name: l.name, color: l.color, isLesion: l.is_lesion,
          })),
          findings: [],
          slices: [],
        });
      }
      groups.get(uid)!.findings.push({ region, geo });
    }
    const sets = [...groups.values()];
    if (!sets.length) return of([] as OverlaySet[]);
    return forkJoin(sets.map(set =>
      this.http.get<DicomJson[]>(
        `/api/v1/dicomweb/studies/${study.studyInstanceUid}/series/${set.overlaySeriesUid}/metadata`,
      ).pipe(
        map(meta => ({ ...set, slices: this.pairs(meta) })),
        catchError(() => of({ ...set, slices: [] })),
      ),
    ));
  }

  /**
   * Explain an empty page precisely: not finished / failed / old AI version /
   * overlay build failed / genuinely no findings.
   */
  private diagnose(regions: SuggestedRegion[]): { title: string; detail: string; action: string } | null {
    const job = this.job();
    if (!job) {
      return { title: 'No AI analysis yet', detail: 'This study has not been analysed by the AI.',
               action: 'Open the study in the viewer and press Run AI.' };
    }
    if (job.status === 'QUEUED' || job.status === 'RUNNING') {
      return { title: 'AI analysis still running', detail: `Status: ${job.status}.`,
               action: 'Come back when it shows DONE — CT can take several minutes.' };
    }
    if (job.status !== 'DONE') {
      return { title: 'AI analysis did not finish',
               detail: job.errorMessage?.replace(/^Not analysed:\s*/, '') || `Status: ${job.status}.`,
               action: 'Check the reason above; run the AI again if it was a temporary error.' };
    }
    if (!regions.length) {
      return { title: 'The AI found nothing to draw',
               detail: `${job.modelName} v${job.modelVersion} finished with no suspicious finding in the analysed series.`,
               action: 'Review all images as usual.' };
    }
    const geos = regions.map(r => parseGeometry(r) as Record<string, unknown>);
    const failed = geos.find(g => typeof g['overlay_error'] === 'string');
    if (failed) {
      return { title: 'Coloured images could not be created',
               detail: `${regions.length} finding(s) were saved, but drawing them failed: ${failed['overlay_error']}`,
               action: 'Check the AI service log (docker logs mri_inference) for "overlay_failed", then run the AI again.' };
    }
    if (!geos.some(g => g['ai_function'] || g['legend'])) {
      return { title: 'Made by an older AI version',
               detail: `These ${regions.length} finding(s) come from ${job.modelName} v${job.modelVersion}, ` +
                       'which did not create coloured images.',
               action: 'Rebuild the AI service (docker compose up -d --build inference), then press Run AI again.' };
    }
    return null;
  }

  /** Overlay instance → original slice, from ImageComments + SourceImageSequence. */
  private pairs(meta: DicomJson[]): SlicePair[] {
    return meta.map(m => {
      const comment: string = m['00204000']?.Value?.[0] ?? '';
      const src = m['00082112']?.Value?.[0]?.['00081155']?.Value?.[0]
        ?? (comment.match(/source SOP ([\d.]+)/)?.[1] ?? '');
      const sliceNo = Number(comment.match(/slice (\d+)/)?.[1] ?? m['00200013']?.Value?.[0] ?? 0);
      const segs = (comment.match(/segments ([\d,]*)/)?.[1] ?? '').split(',').filter(Boolean).map(Number);
      return { overlaySop: m['00080018']?.Value?.[0], sourceSop: src, sliceNo, segments: segs };
    }).filter(p => p.overlaySop && p.sourceSop).sort((a, b) => a.sliceNo - b.sliceNo);
  }

  /** Cache key of an original slice: its SOP plus the window it is rendered with. */
  private originalKey(set: OverlaySet, sop: string): string {
    return set.window ? `${sop}@${set.window.centre},${set.window.width}` : sop;
  }

  /** Fetch a rendered JPEG through the authenticated DICOMweb proxy (cached). */
  private load(seriesUid: string, sop: string, key: string, window: OverlaySet['window']): void {
    if (!sop || this.images()[key] || this.pending.has(key)) return;
    const study = this.study();
    if (!study) return;
    this.pending.add(key);
    // Same window as the overlay, so the two panels differ only by the AI drawing.
    const query = window ? `?window=${window.centre},${window.width},linear` : '';
    this.http.get(
      `/api/v1/dicomweb/studies/${study.studyInstanceUid}/series/${seriesUid}/instances/${sop}/rendered${query}`,
      { responseType: 'blob', headers: new HttpHeaders({ Accept: 'image/jpeg' }) },
    ).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: blob => {
        this.pending.delete(key);
        this.images.update(m => ({ ...m, [key]: URL.createObjectURL(blob) }));
      },
      error: () => this.pending.delete(key),
    });
  }

  private preload(): void {
    const set = this.current();
    if (!set) return;
    for (let d = -2; d <= 2; d++) {
      const p = set.slices[this.index() + d];
      if (!p) continue;
      this.load(set.overlaySeriesUid, p.overlaySop, p.overlaySop, null);
      this.load(set.sourceSeriesUid, p.sourceSop, this.originalKey(set, p.sourceSop), set.window);
    }
  }

  // ── Navigation ───────────────────────────────────────────────────────────

  selectSet(i: number): void {
    this.active.set(i);
    const set = this.sets()[i];
    // open on the slice with the most findings
    const best = set?.slices.reduce((bi, s, si, arr) => (s.segments.length > arr[bi].segments.length ? si : bi), 0) ?? 0;
    this.index.set(best);
    this.preload();
  }

  go(i: number): void {
    const n = this.sliceCount();
    if (!n) return;
    this.index.set(Math.max(0, Math.min(n - 1, i)));
    this.preload();
  }

  /** Overlay-slice indexes where this finding is drawn. */
  private slicesOf(f: Finding): number[] {
    const set = this.current();
    const seg = this.segmentOf(f);
    if (!set || seg == null) return [];
    return set.slices.map((s, i) => (s.segments.includes(seg) ? i : -1)).filter(i => i >= 0);
  }

  private segmentOf(f: Finding): number | undefined {
    return (f.geo['segment_number'] as number | undefined) ?? this.current()?.legend[0]?.segmentNumber;
  }

  /** Jump to the middle slice showing this finding. */
  jumpToFinding(f: Finding): void {
    const hits = this.slicesOf(f);
    if (hits.length) this.go(hits[Math.floor(hits.length / 2)]);
  }

  isOnSlice(f: Finding): boolean {
    const seg = this.segmentOf(f);
    return seg != null && !!this.slice()?.segments.includes(seg);
  }

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { this.go(this.index() + 1); e.preventDefault(); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { this.go(this.index() - 1); e.preventDefault(); }
    if (e.key === ' ' && this.mode() === 'flick') { this.showOverlay.update(v => !v); e.preventDefault(); }
    if (e.key === 'o' || e.key === 'O') { this.mode.set(this.mode() === 'side' ? 'flick' : 'side'); }
  }

  onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.go(this.index() + (e.deltaY > 0 ? 1 : -1));
  }

  // ── Review ───────────────────────────────────────────────────────────────

  review(f: Finding, decision: 'ACCEPTED' | 'REJECTED'): void {
    this.reviewing.set(f.region.id);
    this.analysis.reviewRegion(f.region.id, decision).subscribe({
      next: (updated) => {
        this.reviewing.set(null);
        this.sets.update(sets => sets.map(set => ({
          ...set,
          findings: set.findings.map(x => x.region.id === updated.id ? { ...x, region: updated } : x),
        })));
        this.snackBar.open(`${f.region.label}: ${decision === 'ACCEPTED' ? 'accepted' : 'rejected'}`,
          undefined, { duration: 1800 });
      },
      error: (e: HttpErrorResponse) => {
        this.reviewing.set(null);
        this.snackBar.open(e.error?.message || 'Could not save the review', 'Dismiss', { duration: 4000 });
      },
    });
  }

  // ── 3D Slicer ────────────────────────────────────────────────────────────

  /**
   * Opens the analysed series and the AI segmentation (DICOM SEG) in 3D Slicer.
   * The one-hour token covers only those series, so Slicer downloads nothing else.
   */
  openInSlicer(): void {
    const set = this.current();
    const study = this.study();
    if (!set || !study?.studyInstanceUid) return;
    const series = [set.sourceSeriesUid, set.segSeriesUid].filter((s): s is string => !!s);
    this.launchingSlicer.set(true);
    this.slicerTokens.createLaunch(this.studyId(), series)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.launchingSlicer.set(false);
          window.location.assign(this.slicerTokens.slicerUrl(res.studyUid ?? study.studyInstanceUid!, res.secret));
          this.snackBar.open(
            'Sent to 3D Slicer: the analysed series and the AI segmentation. Load both in the DICOM '
            + 'browser — the segmentation needs the QuantitativeReporting extension.', 'OK', { duration: 9000 });
        },
        error: (e: HttpErrorResponse) => {
          this.launchingSlicer.set(false);
          this.snackBar.open(e.error?.message || 'Could not prepare the images for 3D Slicer',
            'Dismiss', { duration: 5000 });
        },
      });
  }

  // ── Display helpers ──────────────────────────────────────────────────────

  colorOf(f: Finding): string {
    return f.geo['color'] ?? '#5c6bc0';
  }

  confidencePct(f: Finding): number {
    return Math.round((f.region.confidence ?? 0) * 100);
  }

  /** Measurements as label/value pairs for the finding card. */
  metrics(f: Finding): { label: string; value: string }[] {
    const g = f.geo;
    if (g.finding === 'organ_volumetry') {
      return [{ label: 'Organs', value: `${g.organs?.length ?? 0} measured` }];
    }
    const out: { label: string; value: string }[] = [];
    const size = g.max_diameter_mm ?? g.mean_axial_diameter_mm;
    if (size != null) out.push({ label: 'Size', value: `${size} mm` });
    if (g.volume_ml != null) out.push({ label: 'Volume', value: `${g.volume_ml} mL${g.volume_is_estimate ? ' (est.)' : ''}` });
    const where = [g.side, g.vertical_zone ? `${g.vertical_zone} zone` : ''].filter(Boolean).join(', ');
    if (where) out.push({ label: 'Location', value: where });
    if (g.enhancing_ml != null) out.push({ label: 'Enhancing', value: `${g.enhancing_ml} mL` });
    if (g.oedema_ml != null) out.push({ label: 'Oedema', value: `${g.oedema_ml} mL` });
    return out;
  }

  statusLabel(s: RegionReviewStatus): string {
    return ({ PENDING: 'Not reviewed', ACCEPTED: 'Accepted', EDITED: 'Edited', REJECTED: 'Rejected' })[s];
  }

  /** Template status-pill colour (shared responsive-table partial). */
  statusPill(s: RegionReviewStatus): string {
    return ({ PENDING: 'pill-orange', ACCEPTED: 'pill-green', EDITED: 'pill-green', REJECTED: 'pill-red' })[s];
  }

  back(): void {
    this.router.navigate([this.canEditReport() ? '/report' : '/study', this.studyId()]);
  }
}

/** Window the overlay was drawn with: recorded by newer AI runs, else inferred like overlay.py. */
function windowFor(geo: Geo): OverlaySet['window'] {
  const w = geo['overlay_window'];
  if (Array.isArray(w) && w.length === 2) {
    const [centre, width] = w as number[];
    const named = [CT_LUNG, CT_SOFT].find(x => x.centre === centre && x.width === width);
    return { centre, width, name: named?.name ?? 'AI window' };
  }
  if (geo.modality !== 'CT') return null;            // MR: percentile window, use the image's own
  return geo.finding === 'lung_nodule' || geo.body_region === 'chest' ? CT_LUNG : CT_SOFT;
}
