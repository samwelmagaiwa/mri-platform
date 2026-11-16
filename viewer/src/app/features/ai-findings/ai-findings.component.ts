import { Component, DestroyRef, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSliderModule } from '@angular/material/slider';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { StudyService } from '../../core/services/study.service';
import { AnalysisService } from '../../core/services/analysis.service';
import { StudyDetail } from '../../core/models/study.model';
import { AnalysisJob, SuggestedRegion } from '../../core/models/analysis.model';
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

/** All AI pictures for one analysed series (e.g. the chest-CT lung series). */
interface OverlaySet {
  overlaySeriesUid: string;
  sourceSeriesUid: string;
  title: string;
  legend: LegendItem[];
  findings: { region: SuggestedRegion; geo: AiGeometry }[];
  slices: SlicePair[];
}

type DicomJson = Record<string, { vr: string; Value?: any[] }>;

@Component({
  selector: 'app-ai-findings',
  standalone: true,
  imports: [CommonModule, RouterLink, MatIconModule, MatButtonModule, MatSliderModule,
            MatProgressSpinnerModule, MatTooltipModule],
  templateUrl: './ai-findings.component.html',
  styleUrl: './ai-findings.component.scss',
})
export class AiFindingsComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly studies = inject(StudyService);
  private readonly analysis = inject(AnalysisService);
  private readonly destroyRef = inject(DestroyRef);

  readonly studyId = signal('');
  readonly study = signal<StudyDetail | null>(null);
  readonly job = signal<AnalysisJob | null>(null);
  readonly sets = signal<OverlaySet[]>([]);
  readonly active = signal(0);
  readonly index = signal(0);
  readonly mode = signal<'side' | 'flick'>('side');
  readonly showOverlay = signal(true);          // flick mode: overlay vs original
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly images = signal<Record<string, string>>({});   // sop → object URL
  /** Why there is nothing to show (null when overlay images exist). */
  readonly emptyReason = signal<{ title: string; detail: string; action: string } | null>(null);

  readonly current = computed(() => this.sets()[this.active()] ?? null);
  readonly slice = computed(() => this.current()?.slices[this.index()] ?? null);
  readonly sliceCount = computed(() => this.current()?.slices.length ?? 0);
  readonly visibleLegend = computed(() => {
    const s = this.slice(), set = this.current();
    if (!s || !set) return [];
    return set.legend.filter(l => s.segments.includes(l.segmentNumber));
  });

  /** Object URLs for the current slice (null until loaded). */
  readonly originalSrc = computed(() => this.images()[this.slice()?.sourceSop ?? ''] ?? null);
  readonly overlaySrc = computed(() => this.images()[this.slice()?.overlaySop ?? ''] ?? null);
  readonly sliceNo = computed(() => this.slice()?.sliceNo ?? 0);
  readonly findings = computed(() => this.current()?.findings ?? []);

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
      if (region.reviewStatus === 'REJECTED') continue;
      const geo = parseGeometry(region) as AiGeometry & Record<string, any>;
      const uid = geo['overlay_series_uid'];
      if (!uid) continue;
      if (!groups.has(uid)) {
        groups.set(uid, {
          overlaySeriesUid: uid,
          sourceSeriesUid: geo['source_series_uid'],
          title: [geo.modality, geo.body_region].filter(Boolean).join(' · ') +
                 (geo.series?.length ? ` — ${geo.series[0]}` : ''),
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
    const usable = regions.filter(r => r.reviewStatus !== 'REJECTED');
    if (!regions.length) {
      return { title: 'The AI found nothing to draw',
               detail: `${job.modelName} v${job.modelVersion} finished with no suspicious finding in the analysed series.`,
               action: 'Review all images as usual.' };
    }
    if (!usable.length) {
      return { title: 'All AI findings were rejected', detail: 'Rejected findings are not drawn.',
               action: 'Un-reject a finding in the viewer to see it here.' };
    }
    const geos = usable.map(r => parseGeometry(r) as Record<string, unknown>);
    const failed = geos.find(g => typeof g['overlay_error'] === 'string');
    if (failed) {
      return { title: 'Coloured images could not be created',
               detail: `${usable.length} finding(s) were saved, but drawing them failed: ${failed['overlay_error']}`,
               action: 'Check the AI service log (docker logs mri_inference) for "overlay_failed", then run the AI again.' };
    }
    if (!geos.some(g => g['ai_function'] || g['legend'])) {
      return { title: 'Made by an older AI version',
               detail: `These ${usable.length} finding(s) come from ${job.modelName} v${job.modelVersion}, ` +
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

  /** Fetch a rendered JPEG through the authenticated DICOMweb proxy (cached). */
  private load(seriesUid: string, sop: string): void {
    if (!sop || this.images()[sop] || this.pending.has(sop)) return;
    const study = this.study();
    if (!study) return;
    this.pending.add(sop);
    this.http.get(
      `/api/v1/dicomweb/studies/${study.studyInstanceUid}/series/${seriesUid}/instances/${sop}/rendered`,
      { responseType: 'blob', headers: new HttpHeaders({ Accept: 'image/jpeg' }) },
    ).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: blob => {
        this.pending.delete(sop);
        this.images.update(m => ({ ...m, [sop]: URL.createObjectURL(blob) }));
      },
      error: () => this.pending.delete(sop),
    });
  }

  private preload(): void {
    const set = this.current();
    if (!set) return;
    for (let d = -2; d <= 2; d++) {
      const p = set.slices[this.index() + d];
      if (!p) continue;
      this.load(set.overlaySeriesUid, p.overlaySop);
      this.load(set.sourceSeriesUid, p.sourceSop);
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

  jumpTo(segmentNumber: number | undefined): void {
    const set = this.current();
    if (!set || segmentNumber == null) return;
    const hits = set.slices.map((s, i) => (s.segments.includes(segmentNumber) ? i : -1)).filter(i => i >= 0);
    if (hits.length) this.go(hits[Math.floor(hits.length / 2)]);
  }

  /** Jump to the middle slice showing this finding (its own colour, or the series' first segment). */
  jumpToFinding(f: { geo: AiGeometry }): void {
    const own = (f.geo as Record<string, unknown>)['segment_number'] as number | undefined;
    this.jumpTo(own ?? this.current()?.legend[0]?.segmentNumber);
  }

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { this.go(this.index() + 1); e.preventDefault(); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { this.go(this.index() - 1); e.preventDefault(); }
    if (e.key === ' ' && this.mode() === 'flick') { this.showOverlay.update(v => !v); e.preventDefault(); }
  }

  onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.go(this.index() + (e.deltaY > 0 ? 1 : -1));
  }

  findingColor(geo: AiGeometry & Record<string, any>): string {
    return geo['color'] ?? '#5c6bc0';
  }

  findingText(f: { region: SuggestedRegion; geo: AiGeometry }): string {
    const g = f.geo;
    if (g.finding === 'organ_volumetry') return `${g.organs?.length ?? 0} organs measured`;
    const size = g.mean_axial_diameter_mm ?? g.max_diameter_mm;
    return [size != null ? `${size} mm` : '', g.volume_ml != null ? `${g.volume_ml} mL` : '', g.side ?? '']
      .filter(Boolean).join(' · ');
  }

  back(): void {
    this.router.navigate(['/report', this.studyId()]);
  }
}
