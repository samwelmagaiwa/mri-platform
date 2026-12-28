import { Component, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';

import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef, MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HttpClient } from '@angular/common/http';
import { SyncResultDialogComponent, SyncResultDialogData } from './sync-result-dialog.component';

interface OrthancStudyPreview {
  orthancId: string;
  patientName: string | null;
  patientId: string | null;
  studyDate: string | null;
  description: string | null;
  modality: string | null;
  alreadyImported: boolean;
}

interface SyncResult {
  registered: number;
  skipped: number;
  failed: number;
  errors: string[];
}

@Component({
    selector: 'app-pacs-import-dialog',
    imports: [
    MatButtonModule,
    MatDialogModule,
    MatIconModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatTooltipModule
],
    template: `
    <div class="dlg-header">
      <mat-icon>cloud_download</mat-icon>
      <h2 mat-dialog-title>Import from PACS</h2>
    </div>

    @if (searching() || importing()) {
      <mat-progress-bar mode="indeterminate" class="dlg-progress"></mat-progress-bar>
    }

    <mat-dialog-content>
      <!-- Search row -->
      <div class="search-row">
        <div class="search-box">
          <mat-icon>person_search</mat-icon>
          <input type="search"
                 placeholder="Search Orthanc by patient name… (leave empty to list all)"
                 [value]="searchQuery()"
                 (input)="searchQuery.set($any($event.target).value)"
                 (keydown.enter)="searchPacs()"
                 aria-label="Patient name" />
        </div>
        <button mat-flat-button color="primary" class="search-btn" [disabled]="searching()" (click)="searchPacs()">
          @if (searching()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>search</mat-icon> }
          Search PACS
        </button>
      </div>

      <!-- Results -->
      @if (searchResults().length > 0) {
        <div class="results-tools">
          <span class="results-info">
            <strong>{{ searchResults().length }}</strong> {{ searchResults().length === 1 ? 'study' : 'studies' }} found ·
            <strong>{{ newResultCount() }}</strong> new
          </span>
          <button mat-button (click)="toggleSelectAll()" [disabled]="newResultCount() === 0">
            <mat-icon>{{ allNewSelected() ? 'deselect' : 'select_all' }}</mat-icon>
            {{ allNewSelected() ? 'Deselect all' : 'Select all new' }}
          </button>
        </div>

        <div class="table-wrap">
          <table class="ptable">
            <thead>
              <tr>
                <th class="col-chk"></th>
                <th>Patient name</th>
                <th class="col-pid">Patient ID</th>
                <th class="col-date">Study date</th>
                <th>Description</th>
                <th class="col-mod">Modality</th>
                <th class="col-st">Status</th>
              </tr>
            </thead>
            <tbody>
              @for (s of searchResults(); track s.orthancId) {
                <tr [class.row-imported]="s.alreadyImported" [class.row-sel]="isSelected(s.orthancId)">
                  <td class="col-chk">
                    @if (!s.alreadyImported) {
                      <input type="checkbox" [checked]="isSelected(s.orthancId)"
                             (change)="toggleSelect(s.orthancId)"
                             [attr.aria-label]="'Select ' + (s.patientName || 'study')" />
                    } @else {
                      <mat-icon class="done-icon">check</mat-icon>
                    }
                  </td>
                  <td class="cell-strong"><span class="ellipsis">{{ s.patientName || '—' }}</span></td>
                  <td class="col-pid mono">{{ s.patientId || '—' }}</td>
                  <td class="col-date">{{ s.studyDate ? formatDate(s.studyDate) : '—' }}</td>
                  <td><span class="ellipsis">{{ s.description || '—' }}</span></td>
                  <td class="col-mod"><span class="mod-chip">{{ s.modality || '—' }}</span></td>
                  <td class="col-st">
                    @if (s.alreadyImported) {
                      <span class="status-pill pill-grey"><span class="dot"></span>Imported</span>
                    } @else {
                      <span class="status-pill pill-blue"><span class="dot"></span>New</span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else if (searched() && !searching()) {
        <div class="pacs-empty"><mat-icon>search_off</mat-icon> No studies found for that search.</div>
      } @else if (!searching()) {
        <div class="pacs-hint">
          <mat-icon>info</mat-icon>
          Search Orthanc to choose which studies to import, or use <strong>Sync All</strong> in the page header to import everything at once.
        </div>
      }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close>Close</button>
      <button mat-flat-button color="primary"
              [disabled]="selectedIds().size === 0 || importing()"
              (click)="importSelected()">
        @if (importing()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>download</mat-icon> }
        Import selected ({{ selectedIds().size }})
      </button>
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header {
      display: flex; align-items: center; gap: 10px;
      padding: 20px 24px 0;
      mat-icon { color: #327ebd; font-size: 26px; width: 26px; height: 26px; }
      h2 { margin: 0; font-size: 1.15rem; font-weight: 600; color: #263238; }
    }
    [mat-dialog-title] { padding: 0 !important; }
    .dlg-progress { margin: 8px 0 0; }
    mat-dialog-content {
      padding: 16px 24px !important;
      max-height: 65vh;
      min-width: min(820px, 90vw);
    }
    .search-row { display: flex; gap: 10px; align-items: center; margin-bottom: 16px; }
    .search-box {
      flex: 1; display: flex; align-items: center; gap: 8px;
      border: 1px solid #cfd8dc; border-radius: 6px; padding: 0 12px;
      background: #fafafa;
      mat-icon { color: #90a4ae; font-size: 20px; width: 20px; height: 20px; flex-shrink: 0; }
      input {
        flex: 1; border: none; background: transparent; outline: none;
        font-size: .9rem; color: #263238; height: 40px;
      }
    }
    .search-btn { height: 40px; white-space: nowrap; gap: 6px; }
    .results-tools {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 10px; flex-wrap: wrap; gap: 8px;
    }
    .results-info { font-size: .88rem; color: #546e7a; }
    .table-wrap { overflow-x: auto; }
    .ptable {
      width: 100%; border-collapse: collapse; font-size: .85rem;
      th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid #eceff1; }
      thead th { background: #f5f7fa; color: #546e7a; font-weight: 600; font-size: .78rem;
                 text-transform: uppercase; letter-spacing: .04em; white-space: nowrap; }
      tr:hover td { background: #f9fbff; }
      tr.row-imported td { opacity: .6; }
      tr.row-sel td { background: #e3f2fd; }
    }
    .col-chk  { width: 36px; text-align: center; }
    .col-pid  { width: 110px; }
    .col-date { width: 100px; }
    .col-mod  { width: 80px; text-align: center; }
    .col-st   { width: 90px; }
    .cell-strong { font-weight: 500; }
    .ellipsis { display: block; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mono { font-family: Consolas, monospace; font-size: .8rem; }
    .mod-chip {
      display: inline-block; padding: 2px 8px; border-radius: 10px;
      background: #e3f2fd; color: #1565c0; font-size: .78rem; font-weight: 600;
    }
    .done-icon { color: #43a047; font-size: 18px; width: 18px; height: 18px; }
    .status-pill { display: inline-flex; align-items: center; gap: 5px; font-size: .78rem;
                   font-weight: 500; padding: 2px 8px; border-radius: 10px; }
    .pill-grey  { background: #eceff1; color: #546e7a; }
    .pill-blue  { background: #e3f2fd; color: #1565c0; }
    .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .pacs-empty, .pacs-hint {
      display: flex; align-items: center; gap: 10px; padding: 24px 16px;
      color: #78909c; font-size: .9rem; border-radius: 6px; background: #f5f7fa;
      mat-icon { font-size: 20px; width: 20px; height: 20px; flex-shrink: 0; }
    }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
  `]
})
export class PacsImportDialogComponent {
  private readonly http = inject(HttpClient);
  private readonly snackBar = inject(MatSnackBar);
  private readonly ref = inject(MatDialogRef<PacsImportDialogComponent>);
  private readonly dialog = inject(MatDialog);

  readonly searchQuery   = signal('');
  readonly searching     = signal(false);
  readonly searched      = signal(false);
  readonly searchResults = signal<OrthancStudyPreview[]>([]);
  readonly selectedIds   = signal<Set<string>>(new Set());
  readonly importing     = signal(false);

  readonly newResultCount = computed(() => this.searchResults().filter(s => !s.alreadyImported).length);
  readonly allNewSelected = computed(() => {
    const importable = this.searchResults().filter(s => !s.alreadyImported).map(s => s.orthancId);
    return importable.length > 0 && importable.every(id => this.selectedIds().has(id));
  });

  searchPacs(): void {
    this.searching.set(true);
    this.searchResults.set([]);
    this.selectedIds.set(new Set());
    const q = this.searchQuery();
    this.http.get<OrthancStudyPreview[]>(`/api/v1/admin/pacs/search${q ? '?q=' + encodeURIComponent(q) : ''}`).subscribe({
      next: results => {
        this.searchResults.set(results);
        this.searching.set(false);
        this.searched.set(true);
        if (results.length === 0) this.snackBar.open('No studies found.', 'OK');
      },
      error: () => {
        this.searching.set(false);
        this.snackBar.open('Could not reach Orthanc PACS.', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  toggleSelect(orthancId: string): void {
    this.selectedIds.update(set => {
      const next = new Set(set);
      if (next.has(orthancId)) next.delete(orthancId);
      else next.add(orthancId);
      return next;
    });
  }

  toggleSelectAll(): void {
    const importable = this.searchResults().filter(s => !s.alreadyImported).map(s => s.orthancId);
    const allSel = importable.every(id => this.selectedIds().has(id));
    this.selectedIds.set(allSel ? new Set() : new Set(importable));
  }

  isSelected(orthancId: string): boolean { return this.selectedIds().has(orthancId); }

  importSelected(): void {
    const ids = Array.from(this.selectedIds());
    if (!ids.length) return;
    this.importing.set(true);
    this.http.post<SyncResult>('/api/v1/admin/pacs/sync/selected', { orthancIds: ids }).subscribe({
      next: result => {
        this.importing.set(false);
        this.selectedIds.set(new Set());
        this.searchResults.update(list =>
          list.map(s => ids.includes(s.orthancId) ? { ...s, alreadyImported: true } : s)
        );
        const data: SyncResultDialogData = { ...result, source: 'import' };
        this.dialog.open(SyncResultDialogComponent, { width: '440px', data });
      },
      error: () => {
        this.importing.set(false);
        this.snackBar.open('Import failed. Check API logs.', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  formatDate(dicomDate: string): string {
    if (!dicomDate || dicomDate.length !== 8) return dicomDate;
    return `${dicomDate.substring(6, 8)}/${dicomDate.substring(4, 6)}/${dicomDate.substring(0, 4)}`;
  }
}
