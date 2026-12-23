import { Injectable, effect, inject, signal } from '@angular/core';
import { DEFAULT_PREFS, LEGACY_HANGING_JSONS } from './prefs.defaults';
import { Prefs } from './prefs.model';
import { PpAuthService } from './auth/pp-auth.service';
import { I18nService } from './i18n/i18n.service';
import { isLang } from './i18n/translate';
import { sanitizeSectionOrder } from '../worklist/section-order';
import { sanitizeExamListWidth, sanitizeLayout } from '../worklist/split-layout';
import { sanitizeGridColumns } from '../worklist/grid-columns';
import { sanitizeWorklistConfig } from '../worklist/worklist-config';
import { isVrQuality } from '../viewer/mpr/vr-quality';
import { isMprLayout } from '../viewer/mpr/mpr-layout';
import { sanitizeIdleMinutes, sanitizePixelPitch, sanitizePrefetch, sanitizeWheelForward } from './prefs-limits';

/** Loads/saves per-user preferences in localStorage and keeps every open window in sync. */
@Injectable({ providedIn: 'root' })
export class PrefsService {
  private readonly auth = inject(PpAuthService);
  private readonly i18n = inject(I18nService);
  readonly prefs = signal<Prefs>(structuredClone(DEFAULT_PREFS));
  private loadedFor: string | null = null;

  constructor() {
    effect(() => {
      const user = this.auth.user()?.username ?? null;
      if (user !== this.loadedFor) {
        this.loadedFor = user;
        this.prefs.set(user ? this.read(user) : structuredClone(DEFAULT_PREFS));
      }
    }, { allowSignalWrites: true });

    // The signed-in user's chosen language drives the interface; signing out leaves the last one in place.
    effect(() => {
      const lang = this.prefs().language;
      if (this.loadedFor && isLang(lang)) this.i18n.setLang(lang);
    }, { allowSignalWrites: true });

    window.addEventListener('storage', (e) => {
      if (this.loadedFor && e.key === this.key(this.loadedFor)) this.prefs.set(this.read(this.loadedFor));
    });
  }

  patch(partial: Partial<Prefs>): void {
    this.prefs.update((p) => ({ ...p, ...partial }));
    this.save();
  }

  resetAll(): void {
    // Presets go back to their defaults; the language is a personal choice, not a preset, and stays.
    // The arrangement of the windows (section order, pane sizes, folded sections) is the user's too, not a preset.
    const { language, worklistOrder, worklistLayout, gridColumns, viewerExamWidth, worklistConfig } = this.prefs();
    this.prefs.set({
      ...structuredClone(DEFAULT_PREFS),
      ...(language ? { language } : {}), ...(worklistOrder ? { worklistOrder } : {}),
      ...(worklistLayout ? { worklistLayout } : {}), ...(gridColumns ? { gridColumns } : {}), ...(viewerExamWidth !== undefined ? { viewerExamWidth } : {}), ...(worklistConfig ? { worklistConfig } : {}),
    });
    this.save();
  }

  private save(): void {
    if (!this.loadedFor) return;
    try { localStorage.setItem(this.key(this.loadedFor), JSON.stringify(this.prefs())); } catch { /* quota / disabled */ }
  }

  private key(user: string): string {
    return `pp.prefs.${user}`;
  }

  /** Stored values are merged over the defaults so new settings appear after an upgrade. */
  private read(user: string): Prefs {
    const base = structuredClone(DEFAULT_PREFS);
    try {
      const raw = localStorage.getItem(this.key(user));
      if (!raw) return base;
      const stored = JSON.parse(raw) as Partial<Prefs>;
      const merged = { ...base, ...stored, overlay: { ...base.overlay, ...(stored.overlay ?? {}) } };
      if (merged.worklistOrder !== undefined) merged.worklistOrder = sanitizeSectionOrder(merged.worklistOrder);
      if (merged.worklistLayout !== undefined) merged.worklistLayout = sanitizeLayout(merged.worklistLayout);
      if (merged.gridColumns !== undefined) merged.gridColumns = sanitizeGridColumns(merged.gridColumns);
      if (merged.viewerExamWidth !== undefined) merged.viewerExamWidth = sanitizeExamListWidth(merged.viewerExamWidth);
      merged.idleMinutes = sanitizeIdleMinutes(merged.idleMinutes);
      merged.wheelForward = sanitizeWheelForward(merged.wheelForward);
      merged.prefetch = sanitizePrefetch(merged.prefetch);
      if (merged.worklistConfig !== undefined) merged.worklistConfig = sanitizeWorklistConfig(merged.worklistConfig);
      if (merged.importRecursive !== undefined && typeof merged.importRecursive !== 'boolean') delete merged.importRecursive;
      merged.realSizePitchMm = sanitizePixelPitch(merged.realSizePitchMm);
      if (merged.vrQuality !== undefined && !isVrQuality(merged.vrQuality)) delete merged.vrQuality;
      if (merged.mprLayout !== undefined && !isMprLayout(merged.mprLayout)) delete merged.mprLayout;
      if (!isLang(merged.language)) delete merged.language; // stored values are untrusted: only a known language is kept
      // Hanging presets that were never edited still hold an earlier release's defaults: move them to the current ones.
      if (LEGACY_HANGING_JSONS.includes(JSON.stringify(stored.hanging))) merged.hanging = base.hanging;
      return merged;
    } catch {
      return base;
    }
  }
}
