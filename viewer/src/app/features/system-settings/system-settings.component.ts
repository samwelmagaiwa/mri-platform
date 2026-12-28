import { Component, HostListener, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe, UpperCasePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';

/** GET/PUT /api/v1/admin/settings */
export interface Setting {
  key: string;
  category: string;
  categoryLabel: string;
  label: string;
  description: string;
  type: 'TEXT' | 'MINUTES' | 'HOURS' | 'DAYS' | 'EMAIL_LIST';
  unit: string;
  value: string;
  defaultValue: string;
  customised: boolean;
  min: number;
  max: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

interface Group {
  category: string;
  label: string;
  icon: string;
  settings: Setting[];
}

const GROUP_ICONS: Record<string, string> = {
  REPORTS: 'description',
  CRITICAL: 'priority_high',
  WORKLIST: 'event_note',
  AI: 'psychology',
};

/**
 * Hospital policy settings (report header, critical results, scanner worklist, AI). Changes apply
 * at once without a restart; infrastructure and secrets stay in .env.
 */
@Component({
    selector: 'app-system-settings',
    imports: [DatePipe, UpperCasePipe, MatButtonModule, MatIconModule, MatProgressBarModule, MatProgressSpinnerModule,
        MatTooltipModule],
    templateUrl: './system-settings.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './system-settings.component.scss'
})
export class SystemSettingsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly snackBar = inject(MatSnackBar);

  readonly settings = signal<Setting[]>([]);
  /** Edited values by key (only keys the admin touched). */
  readonly draft = signal<Record<string, string>>({});
  /** Server validation messages by key. */
  readonly errors = signal<Record<string, string>>({});
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly loadError = signal<string | null>(null);

  readonly groups = computed<Group[]>(() => {
    const byCategory = new Map<string, Group>();
    for (const s of this.settings()) {
      let g = byCategory.get(s.category);
      if (!g) {
        g = { category: s.category, label: s.categoryLabel, icon: GROUP_ICONS[s.category] ?? 'tune', settings: [] };
        byCategory.set(s.category, g);
      }
      g.settings.push(s);
    }
    return [...byCategory.values()];
  });

  /**
   * Groups split over two columns of similar height: each group, in order, goes to the shorter
   * column (height ~ number of settings plus the card header). A plain grid would make each row as
   * tall as its tallest card and leave gaps beside short cards.
   */
  readonly columns = computed<Group[][]>(() => {
    const cols: Group[][] = [[], []];
    const height = [0, 0];
    for (const g of this.groups()) {
      const i = height[0] <= height[1] ? 0 : 1;
      cols[i].push(g);
      height[i] += g.settings.length + 1;
    }
    return cols;
  });

  /** Keys whose edited value differs from the saved one. */
  readonly dirtyKeys = computed(() => {
    const d = this.draft();
    return this.settings().filter(s => s.key in d && this.clean(s, d[s.key]) !== s.value).map(s => s.key);
  });

  readonly customisedCount = computed(() => this.settings().filter(s => s.customised).length);

  readonly lastChange = computed(() => this.settings()
    .filter(s => s.updatedAt)
    .sort((a, b) => b.updatedAt!.localeCompare(a.updatedAt!))[0] ?? null);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.http.get<Setting[]>('/api/v1/admin/settings').subscribe({
      next: list => {
        this.settings.set(list);
        this.draft.set({});
        this.errors.set({});
        this.loadError.set(null);
        this.loading.set(false);
      },
      error: err => {
        this.loadError.set(err.error?.error ?? 'Could not load the settings');
        this.loading.set(false);
      },
    });
  }

  /** Value shown in the field: the edit if any, otherwise the saved value. */
  current(s: Setting): string {
    const d = this.draft();
    return s.key in d ? d[s.key] : s.value;
  }

  isDirty(s: Setting): boolean {
    return this.dirtyKeys().includes(s.key);
  }

  /** True when the field would end up on the default (after saving). */
  isDefault(s: Setting): boolean {
    return this.clean(s, this.current(s)) === s.defaultValue;
  }

  edit(s: Setting, value: string): void {
    this.draft.update(d => ({ ...d, [s.key]: value }));
    if (this.errors()[s.key]) {
      this.errors.update(e => {
        const { [s.key]: _removed, ...rest } = e;
        return rest;
      });
    }
  }

  resetToDefault(s: Setting): void {
    this.edit(s, s.defaultValue);
  }

  discard(): void {
    this.draft.set({});
    this.errors.set({});
  }

  save(): void {
    const keys = this.dirtyKeys();
    if (!keys.length) return;
    const values: Record<string, string> = {};
    for (const k of keys) values[k] = this.draft()[k];
    this.saving.set(true);
    this.http.put<Setting[]>('/api/v1/admin/settings', { values }).subscribe({
      next: list => {
        this.settings.set(list);
        this.draft.set({});
        this.errors.set({});
        this.saving.set(false);
        this.snackBar.open(`${keys.length} setting${keys.length === 1 ? '' : 's'} saved. In effect now.`, 'OK',
          { duration: 4000, panelClass: 'snack-success' });
      },
      error: err => {
        this.saving.set(false);
        if (err.status === 400 && err.error?.fields) {
          this.errors.set(err.error.fields);
          this.snackBar.open('Some values are not valid. Nothing was saved.', 'OK', { duration: 5000 });
        } else {
          this.snackBar.open(err.error?.error ?? 'Could not save the settings', 'Dismiss', { panelClass: 'snack-error' });
        }
      },
    });
  }

  /** Long durations in words, e.g. 4320 minutes = 3 days. */
  readable(s: Setting): string | null {
    const n = Number(this.current(s));
    if (!Number.isFinite(n) || n <= 0) return null;
    const minutes = s.type === 'MINUTES' ? n : s.type === 'HOURS' ? n * 60 : s.type === 'DAYS' ? n * 1440 : NaN;
    if (!Number.isFinite(minutes)) return null;
    const parts: string[] = [];
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days) parts.push(`${days} day${days === 1 ? '' : 's'}`);
    if (hours) parts.push(`${hours} hour${hours === 1 ? '' : 's'}`);
    if (mins) parts.push(`${mins} minute${mins === 1 ? '' : 's'}`);
    const text = parts.join(' ');
    // Only worth showing when it says something the number alone does not.
    return text === `${n} ${s.unit}` || text === `${n} ${s.unit.replace(/s$/, '')}` ? null : `= ${text}`;
  }

  limits(s: Setting): string {
    if (s.type === 'TEXT') return `${s.min}–${s.max} characters`;
    if (s.type === 'EMAIL_LIST') return `Up to ${s.max} addresses, separated by commas`;
    return `${s.min}–${s.max} ${s.unit}`;
  }

  shownDefault(s: Setting): string {
    if (!s.defaultValue) return 'none';
    return s.unit ? `${s.defaultValue} ${s.unit}` : s.defaultValue;
  }

  @HostListener('window:beforeunload', ['$event'])
  warnUnsaved(e: BeforeUnloadEvent): void {
    if (this.dirtyKeys().length) e.preventDefault();
  }

  private clean(s: Setting, v: string): string {
    const t = (v ?? '').trim();
    if (s.type === 'TEXT') return t.replace(/\s+/g, ' ');
    if (s.type === 'EMAIL_LIST') {
      return [...new Set(t.split(/[,;\s]+/).filter(Boolean).map(e => e.toLowerCase()))].join(', ');
    }
    return /^\d+$/.test(t) ? String(Number(t)) : t;
  }
}
