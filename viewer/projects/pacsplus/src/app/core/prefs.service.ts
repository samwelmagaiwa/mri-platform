import { Injectable, effect, inject, signal } from '@angular/core';
import { DEFAULT_PREFS, LEGACY_HANGING_JSON } from './prefs.defaults';
import { Prefs } from './prefs.model';
import { PpAuthService } from './auth/pp-auth.service';

/** Loads/saves per-user preferences in localStorage and keeps every open window in sync. */
@Injectable({ providedIn: 'root' })
export class PrefsService {
  private readonly auth = inject(PpAuthService);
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

    window.addEventListener('storage', (e) => {
      if (this.loadedFor && e.key === this.key(this.loadedFor)) this.prefs.set(this.read(this.loadedFor));
    });
  }

  patch(partial: Partial<Prefs>): void {
    this.prefs.update((p) => ({ ...p, ...partial }));
    this.save();
  }

  resetAll(): void {
    this.prefs.set(structuredClone(DEFAULT_PREFS));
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
      // Hanging presets that were never edited still hold the first release's defaults: move them to the current ones.
      if (JSON.stringify(stored.hanging) === LEGACY_HANGING_JSON) merged.hanging = base.hanging;
      return merged;
    } catch {
      return base;
    }
  }
}
