import { Injectable, computed, inject, signal } from '@angular/core';
import { data as dcm } from '@dcmjs-org/dcmjs';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { MessageService } from '../ui/messages.service';
import { I18nError, I18nService } from '../core/i18n/i18n.service';
import { ViewExam } from './exam.model';
import {
  buildAnnotationDocument, buildKeyImageDocument, parseAnnotationDocument, parseKeyImageDocument, persistableTools,
} from './reading-docs';
import { ReadingStore } from './reading-store.service';
import { ViewerEngine } from './viewer-engine';

/** Roles the API lets write DICOM (STOW-RS); keep in step with DicomWebProxyController. */
export const WRITE_ROLES = ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN'];

interface Saved { annotations: string; keys: string }
/** What an exam that was never saved has stored: nothing. */
const NOTHING_SAVED: Saved = { annotations: '', keys: '' };

/**
 * Keeps a viewer window's annotations and key images in step with the server: restores the user's
 * last saved set when an exam opens, tells whether anything changed since, and saves on request.
 * Exams read from a disc are never stored. Failures never block reading; they are reported once.
 */
@Injectable()
export class ReadingSession {
  private readonly engine = inject(ViewerEngine);
  private readonly store = inject(ReadingStore);
  private readonly auth = inject(PpAuthService);
  private readonly messages = inject(MessageService);
  private readonly i18n = inject(I18nService);

  private readonly baseline = new Map<string, Saved>();
  private readonly baselineVersion = signal(0);
  private inflight: Promise<boolean> | null = null;

  /** Short status for the UI: what the last load/save did. */
  readonly status = signal('');
  readonly saving = signal(false);

  readonly canSave = computed(() => this.auth.hasRole(...WRITE_ROLES) && this.storable().length > 0);

  /** True when an open exam has annotations or key images that differ from what is stored. */
  readonly dirty = computed(() => {
    this.engine.annotationRevision();
    this.engine.keyImageVersion();
    this.baselineVersion();
    return this.storable().some((e) => this.changed(e));
  });

  /** What the user has already agreed to lose, so that the same question is not asked again on the way out. */
  private accepted = '';

  private revision(): string { return `${this.engine.annotationRevision()}.${this.engine.keyImageVersion()}`; }

  /** Unsaved work that leaving now would throw away without the user having agreed to it. */
  atRisk(): boolean {
    return this.dirty() && this.auth.hasRole(...WRITE_ROLES) && this.accepted !== this.revision();
  }

  private storable(): ViewExam[] {
    return this.engine.exams().filter((e) => !e.local && !!e.studyId);
  }

  private username(): string { return this.auth.user()?.username ?? ''; }

  private signatures(exam: ViewExam): Saved {
    const tools = persistableTools();
    const ids = new Set(exam.series.flatMap((s) => s.images.map((i) => i.imageId)));
    const ann = this.engine.annotationsOf(exam)
      .filter((a) => tools.has(String(a.metadata?.toolName)) && ids.has(String(a.metadata?.referencedImageId)))
      .map((a) => `${a.metadata?.toolName}|${a.metadata?.referencedImageId}|${JSON.stringify((a.data as { handles?: { points?: unknown } })?.handles?.points)}|${(a.data as { text?: string })?.text ?? ''}`)
      .sort();
    return { annotations: ann.join('\n'), keys: this.engine.keyImageUids(exam).join(',') };
  }

  private changed(exam: ViewExam): boolean {
    const base = this.baseline.get(exam.key) ?? NOTHING_SAVED;
    const now = this.signatures(exam);
    return base.annotations !== now.annotations || base.keys !== now.keys;
  }

  // ── Restore ───────────────────────────────────────────────────────────────
  /** Loads the signed-in user's stored annotations and key images for every server exam. */
  async restore(exams: ViewExam[]): Promise<void> {
    const failures: string[] = [];
    for (const exam of exams) {
      if (exam.local || !exam.studyId) continue;
      let restoredAnn = 0;
      try {
        const sr = await this.store.latest(exam.studyUid, 'sr', this.username());
        if (sr) {
          const parsed = parseAnnotationDocument(sr.bytes, exam);
          this.engine.restoreAnnotations(parsed.annotations);
          restoredAnn = parsed.annotations.length;
          if (parsed.rejected) failures.push(this.i18n.t('rd.ignored', { n: parsed.rejected }));
        }
      } catch (e) {
        failures.push(`${this.i18n.t('rd.partAnnotations')}: ${this.detail(e)}`);
      }
      try {
        const ko = await this.store.latest(exam.studyUid, 'ko', this.username());
        if (ko) this.engine.setKeyImages(exam, parseKeyImageDocument(ko.bytes, exam));
      } catch (e) {
        failures.push(`${this.i18n.t('rd.partKeyImages')}: ${this.detail(e)}`);
      }
      this.baseline.set(exam.key, this.signatures(exam));
      this.baselineVersion.update((v) => v + 1);
      if (restoredAnn) this.status.set(this.i18n.t('rd.loaded', { n: restoredAnn }));
    }
    if (failures.length) this.status.set(this.i18n.t('rd.loadFailed', { details: failures.join('; ') }));
  }

  // ── Save ──────────────────────────────────────────────────────────────────
  /** Stores whatever changed. Resolves true when everything is saved (or nothing needed saving). */
  save(): Promise<boolean> {
    this.inflight ??= this.doSave().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  private async doSave(): Promise<boolean> {
    if (!this.auth.hasRole(...WRITE_ROLES)) {
      await this.messages.alert(this.i18n.t('rd.noWrite'), this.i18n.t('common.save'));
      return false;
    }
    this.saving.set(true);
    let ok = true;
    let notes = '';
    try {
      for (const exam of this.storable()) {
        if (!this.changed(exam)) continue;
        const now = this.signatures(exam);
        const base = this.baseline.get(exam.key) ?? NOTHING_SAVED;
        try {
          if (base.annotations !== now.annotations) {
            const series = await this.store.seriesFor(exam.studyUid, 'sr', this.username(), () => dcm.DicomMetaDictionary.uid());
            const doc = buildAnnotationDocument(exam, this.engine.annotationsOf(exam) as never, this.username(), series);
            await this.store.store(exam.studyUid, doc.bytes);
            if (doc.skipped) notes += `${this.i18n.t('rd.skipped', { n: doc.skipped })} `;
          }
          if (base.keys !== now.keys) {
            const series = await this.store.seriesFor(exam.studyUid, 'ko', this.username(), () => dcm.DicomMetaDictionary.uid());
            const doc = buildKeyImageDocument(exam, this.engine.keyImageUids(exam), this.username(), series);
            await this.store.store(exam.studyUid, doc.bytes);
          }
          this.baseline.set(exam.key, now);
          this.baselineVersion.update((v) => v + 1);
        } catch (e) {
          ok = false;
          await this.messages.alert(`${exam.patientName || exam.patientId || this.i18n.t('rd.thisExam')}: ${this.reason(e)}`, this.i18n.t('rd.saveFailedTitle'));
        }
      }
    } finally {
      this.saving.set(false);
    }
    this.status.set(ok ? this.i18n.t('rd.saved', { time: new Date().toLocaleTimeString() }) : this.i18n.t('rd.notSaved'));
    if (ok && notes) await this.messages.alert(notes.trim(), this.i18n.t('common.save'));
    return ok;
  }

  /** User-facing reason for a failed save; never exposes server internals. */
  private reason(e: unknown): string {
    const status = (e as { status?: number })?.status;
    if (status === 401) return this.i18n.t('rd.r401');
    if (status === 403) return this.i18n.t('rd.r403');
    if (status === 413) return this.i18n.t('rd.r413');
    if (e instanceof I18nError) return this.i18n.t(e.key, e.params);
    if (e instanceof Error && !status && !(e as { name?: string }).name?.includes('HttpError')) return e.message;
    return this.i18n.t('rd.rGeneric');
  }

  /** Why loading stored data failed: our own translated errors, else the (technical) error text, else a generic phrase. */
  private detail(e: unknown): string {
    if (e instanceof I18nError) return this.i18n.t(e.key, e.params);
    return e instanceof Error ? e.message : this.i18n.t('rd.couldNotRead');
  }

  /** Before the exam is closed, reloaded or left: offers to save pending changes. Returns false when the user cancels. */
  async confirmClose(): Promise<boolean> {
    if (!this.atRisk()) return true;
    const save = await this.messages.confirm(this.i18n.t('rd.confirmSave'), this.i18n.t('rd.unsavedTitle'), this.i18n.t('common.save'));
    if (save) return this.save();
    const discard = await this.messages.confirm(this.i18n.t('rd.closeNoSaveQ'), this.i18n.t('rd.unsavedTitle'), this.i18n.t('rd.closeNoSave'), true);
    if (discard) this.accepted = this.revision();
    return discard;
  }
}
