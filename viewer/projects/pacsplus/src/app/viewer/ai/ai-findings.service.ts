import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { MonoTypeOperatorFunction, firstValueFrom, retry, timer } from 'rxjs';
import { Tag, isValidUid, str } from '../../core/dicom-json';
import { DicomWebService } from '../../core/dicomweb.service';
import { parseMultipart } from '../../core/stow';
import { ViewExam, ViewSeries } from '../exam.model';
import { ViewerEngine } from '../viewer-engine';
import { I18nService } from '../../core/i18n/i18n.service';
import { MaskStyle } from './mask-layer';
import { AiSegment, MAX_SEG_BYTES, SegMask, parseSeg } from './seg-parse';

/** One colour per segment, picked to read on black CT/MR and to sit with the viewer's blue/yellow/red accents. */
export const AI_PALETTE: readonly (readonly [number, number, number])[] = [
  [255, 93, 93], [255, 180, 84], [90, 209, 193], [180, 140, 255], [108, 195, 255], [255, 217, 102], [255, 128, 191], [140, 220, 110],
];

export interface AiSegmentView extends AiSegment {
  color: string;
  rgb: readonly [number, number, number];
}

export interface ExamFindings {
  examKey: string;
  title: string;
  mask: SegMask;
  segments: AiSegmentView[];
}

const hex = (c: readonly number[]): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

function retryTransient<T>(): MonoTypeOperatorFunction<T> {
  return retry({
    count: 2,
    delay: (err, attempt) => (err instanceof HttpErrorResponse && (err.status === 0 || err.status >= 500) ? timer(400 * attempt) : Promise.reject(err)),
  });
}

/**
 * The AI findings (DICOM Segmentation) of the open exams: loading, display state and navigation.
 * Failing to load never blocks reading; the reason is shown in `status`.
 */
@Injectable()
export class AiFindings {
  private readonly engine = inject(ViewerEngine);
  private readonly http = inject(HttpClient);
  private readonly dicomweb = inject(DicomWebService);
  private readonly i18n = inject(I18nService);

  readonly findings = signal<ExamFindings[]>([]);
  readonly loading = signal(false);
  /** What the last load found; the text is derived, so it follows the interface language. */
  private readonly outcome = signal<{ count: number; failed: number }>({ count: 0, failed: 0 });
  readonly status = computed(() => {
    const { count, failed } = this.outcome();
    if (failed) return this.i18n.t('ai.statusFailed', { n: failed });
    return count ? this.i18n.t(count === 1 ? 'ai.statusOne' : 'ai.statusMany', { n: count }) : '';
  });
  /** True when some stored findings could not be read. */
  readonly failed = computed(() => this.outcome().failed > 0);
  readonly panelOpen = signal(false);
  readonly visible = signal(true);
  readonly opacity = signal(0.4);
  readonly fill = signal(true);
  readonly outline = signal(true);
  readonly hidden = signal<ReadonlySet<number>>(new Set());

  readonly available = computed(() => this.findings().length > 0);
  /** Findings of the exam shown now. */
  readonly current = computed(() => {
    const ex = this.engine.activeExam();
    return ex ? this.findings().find((f) => f.examKey === ex.key) ?? null : null;
  });
  readonly style = computed<MaskStyle>(() => {
    const colors = new Map<number, readonly [number, number, number]>();
    for (const f of this.findings()) for (const s of f.segments) colors.set(s.number, s.rgb);
    return { visible: this.visible(), opacity: this.opacity(), fill: this.fill(), outline: this.outline(), hidden: this.hidden(), colors };
  });

  constructor() {
    this.engine.maskProvider = (series) => ({ mask: this.maskFor(series), style: this.style() });
    effect(() => { this.style(); this.findings(); this.engine.redrawMasks(); });
  }

  /** Loads the findings stored with each exam; replaces what was loaded before. */
  async load(exams: ViewExam[]): Promise<void> {
    this.findings.set([]);
    this.hidden.set(new Set());
    const targets = exams.filter((e) => !e.local && e.segSeries?.length);
    if (!targets.length) { this.outcome.set({ count: 0, failed: 0 }); return; }
    this.loading.set(true);
    const out: ExamFindings[] = [];
    let failed = 0;
    for (const ex of targets) {
      for (const s of ex.segSeries ?? []) {
        try {
          const mask = parseSeg(await this.fetchSeg(ex.studyUid, s.seriesUid), ex.studyUid);
          const segments = mask.segments.map((seg, i) => {
            const rgb = AI_PALETTE[i % AI_PALETTE.length];
            return { ...seg, rgb, color: hex(rgb) };
          });
          out.push({ examKey: ex.key, title: s.description || this.i18n.t('ai.defaultTitle'), mask, segments });
        } catch {
          failed++;
        }
      }
    }
    this.findings.set(out);
    this.loading.set(false);
    const n = out.reduce((a, f) => a + f.segments.length, 0);
    this.outcome.set({ count: n, failed });
    if (n && !this.panelOpen()) this.panelOpen.set(true);
  }

  /** The mask to draw on a series: only when it lives in the same frame of reference as the segmentation. */
  maskFor(series: ViewSeries | null): SegMask | null {
    if (!series || series.modality === 'SEG') return null;
    const f = this.findings().find((x) => x.examKey === series.examKey);
    if (!f) return null;
    const a = f.mask.frameOfReferenceUid, b = series.frameOfReferenceUid;
    return a && b && a !== b ? null : f.mask;
  }

  toggleSegment(n: number): void {
    this.hidden.update((h) => { const next = new Set(h); if (next.has(n)) next.delete(n); else next.add(n); return next; });
  }

  /** Shows the middle slice of a segment in the active tile. Returns false when its source images are not in the exam. */
  jumpTo(seg: AiSegmentView): boolean {
    const ex = this.engine.activeExam();
    if (!ex || !seg.sopUids.length) return false;
    const sop = seg.sopUids[Math.floor(seg.sopUids.length / 2)];
    const slot = this.engine.activeSlot();
    const shown = this.engine.slots()[slot]?.series;
    const holds = (s: ViewSeries) => s.images.some((i) => i.sopUid === sop);
    const mask = this.current()?.mask;
    const fits = (s: ViewSeries) => this.maskFor(s) === mask && holds(s);
    const target = shown && fits(shown) ? shown : ex.series.filter(fits).sort((a, b) => b.images.length - a.images.length)[0];
    if (!target) return false;
    if (target !== shown) this.engine.assignSeries(slot, target);
    const index = this.engine.visibleImages(target).findIndex((i) => i.sopUid === sop);
    if (index < 0) return false;
    this.engine.goTo(slot, index);
    return true;
  }

  private async fetchSeg(studyUid: string, seriesUid: string): Promise<Uint8Array> {
    if (!isValidUid(studyUid) || !isValidUid(seriesUid)) throw new Error('Invalid UID.');
    const meta = await firstValueFrom(this.dicomweb.getSeriesMetadata(studyUid, seriesUid).pipe(retryTransient()));
    const sop = meta.map((m) => str(m, Tag.SopInstanceUid)).find(isValidUid);
    if (!sop) throw new Error('The series has no instances.');
    const res = await firstValueFrom(this.http.get(`${this.dicomweb.base}/studies/${studyUid}/series/${seriesUid}/instances/${sop}`, {
      headers: new HttpHeaders({ Accept: 'multipart/related; type="application/dicom"' }),
      responseType: 'arraybuffer',
      observe: 'response',
    }).pipe(retryTransient()));
    const body = res.body;
    if (!body || body.byteLength > MAX_SEG_BYTES + 4096) throw new Error('The AI findings are missing or too large.');
    const parts = parseMultipart(new Uint8Array(body), res.headers.get('Content-Type'), MAX_SEG_BYTES);
    if (parts.length !== 1) throw new Error('Unexpected response.');
    return parts[0];
  }
}
