import {
  Component,
  OnInit,
  inject,
  signal,
  computed,
  ChangeDetectionStrategy
} from '@angular/core';

import { HttpClient } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { catchError, of } from 'rxjs';
import { AddEditDicomNodeDialogComponent } from './add-edit-dicom-node-dialog.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { RemoteSearchDialogComponent } from './remote-search-dialog.component';
import { PacsConnectionDialogComponent } from './pacs-connection-dialog.component';

export type DicomNodeType =
  | 'SCANNER' | 'MRI_SCANNER' | 'CT_SCANNER' | 'US_SCANNER' | 'CR_SCANNER'
  | 'MG_SCANNER' | 'XA_SCANNER' | 'RF_SCANNER' | 'NM_SCANNER'
  | 'REMOTE_PACS' | 'PRINTER' | 'WORKSTATION';

/** What a node may do on our PACS (mirrors the API's DicomNodePermissions). */
export interface DicomNodePermissions {
  store: boolean;
  worklist: boolean;
  find: boolean;
  move: boolean;
  get: boolean;
  storageCommitment: boolean;
}

export interface DicomNode {
  name: string;
  aet: string;
  host: string;
  port: number;
  manufacturer: string | null;
  /** UNKNOWN: registered in the PACS before node types were stored — edit it to set one. */
  nodeType: DicomNodeType | 'UNKNOWN';
  permissions: DicomNodePermissions;
  location?: string | null;
  autoSearch?: boolean;
  /** Image streaming port; null when studies are retrieved with C-MOVE. */
  streamPort?: number | null;
}

export interface EchoResult {
  name: string;
  reachable: boolean;
  latencyMs: number;
  message: string;
}

type NodeStatus = 'unknown' | 'testing' | 'online' | 'offline';

interface NodeState {
  node: DicomNode;
  status: NodeStatus;
  latency: number;
}

type PanelMode = 'list' | 'add' | 'edit';

@Component({
    selector: 'app-dicom-nodes',
    imports: [
    MatButtonModule,
    MatIconModule,
    MatInputModule,
    MatFormFieldModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    MatToolbarModule,
    MatButtonToggleModule,
    MatProgressBarModule,
    MatSortModule,
    MatPaginatorModule,
    MatDialogModule
],
    templateUrl: './dicom-nodes.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './dicom-nodes.component.scss'
})
export class DicomNodesComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);

  readonly loading = signal(false);
  readonly nodes = signal<NodeState[]>([]);

  /** All types with their display metadata — used for icon/label lookups. */
  readonly nodeTypes = [
    { value: 'MRI_SCANNER', label: 'MRI Scanner',       icon: 'sensors',         group: 'scanner' },
    { value: 'CT_SCANNER',  label: 'CT Scanner',         icon: 'sensors',         group: 'scanner' },
    { value: 'US_SCANNER',  label: 'Ultrasound',         icon: 'sensors',         group: 'scanner' },
    { value: 'CR_SCANNER',  label: 'X-Ray / CR',         icon: 'sensors',         group: 'scanner' },
    { value: 'MG_SCANNER',  label: 'Mammography',        icon: 'sensors',         group: 'scanner' },
    { value: 'XA_SCANNER',  label: 'X-Ray Angio',        icon: 'sensors',         group: 'scanner' },
    { value: 'RF_SCANNER',  label: 'Fluoroscopy',        icon: 'sensors',         group: 'scanner' },
    { value: 'NM_SCANNER',  label: 'Nuclear Medicine',   icon: 'sensors',         group: 'scanner' },
    { value: 'SCANNER',     label: 'Generic Scanner',    icon: 'sensors',         group: 'scanner' },
    { value: 'REMOTE_PACS', label: 'Remote PACS',        icon: 'dns',             group: 'infra' },
    { value: 'WORKSTATION', label: 'Workstation',         icon: 'desktop_windows', group: 'infra' },
    { value: 'PRINTER',     label: 'DICOM Printer',      icon: 'print',           group: 'infra' },
  ];

  /** Types shown in the filter toggle — Scanners is a meta-group. */
  readonly filterTypes = [
    { value: 'SCANNERS',    label: 'Scanners' },
    { value: 'REMOTE_PACS', label: 'Remote PACS' },
    { value: 'WORKSTATION', label: 'Workstation' },
    { value: 'PRINTER',     label: 'Printer' },
  ];

  private readonly SCANNER_TYPES = new Set([
    'SCANNER', 'MRI_SCANNER', 'CT_SCANNER', 'US_SCANNER', 'CR_SCANNER',
    'MG_SCANNER', 'XA_SCANNER', 'RF_SCANNER', 'NM_SCANNER',
  ]);

  readonly onlineCnt  = computed(() => this.nodes().filter(n => n.status === 'online').length);
  readonly offlineCnt = computed(() => this.nodes().filter(n => n.status === 'offline').length);
  readonly unknownCnt = computed(() => this.nodes().filter(n => n.status === 'unknown').length);

  // ── Table state (client-side) ─────────────────────────────────────────────
  readonly search      = signal('');
  readonly typeFilter  = signal<string>('ALL');
  readonly sort        = signal<Sort>({ active: 'name', direction: 'asc' });
  readonly pageIndex   = signal(0);
  readonly pageSize    = signal(10);
  readonly pageSizeOptions = [5, 10, 25, 50];

  readonly typeCounts = computed(() => {
    const counts: Record<string, number> = { ALL: this.nodes().length };
    counts['SCANNERS'] = this.nodes().filter(n => this.SCANNER_TYPES.has(n.node.nodeType)).length;
    for (const t of this.filterTypes.filter(f => f.value !== 'SCANNERS')) {
      counts[t.value] = this.nodes().filter(n => n.node.nodeType === t.value).length;
    }
    return counts;
  });

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const type = this.typeFilter();
    return this.nodes().filter(ns => {
      if (type !== 'ALL') {
        if (type === 'SCANNERS') {
          if (!this.SCANNER_TYPES.has(ns.node.nodeType)) return false;
        } else if (ns.node.nodeType !== type) return false;
      }
      if (!q) return true;
      const n = ns.node;
      return [n.name, n.aet, n.host, String(n.port), n.manufacturer ?? '']
        .some(v => v.toLowerCase().includes(q));
    });
  });

  readonly sorted = computed(() => {
    const { active, direction } = this.sort();
    const rows = [...this.filtered()];
    if (!active || !direction) return rows;
    const dir = direction === 'asc' ? 1 : -1;
    const statusRank: Record<NodeStatus, number> = { online: 0, testing: 1, unknown: 2, offline: 3 };
    return rows.sort((a, b) => {
      let cmp: number;
      switch (active) {
        case 'status': cmp = statusRank[a.status] - statusRank[b.status]; break;
        case 'aet':    cmp = a.node.aet.localeCompare(b.node.aet); break;
        case 'host':   cmp = a.node.host.localeCompare(b.node.host, undefined, { numeric: true }); break;
        case 'type':   cmp = this.typeLabel(a.node.nodeType).localeCompare(this.typeLabel(b.node.nodeType)); break;
        default:       cmp = a.node.name.localeCompare(b.node.name);
      }
      return cmp * dir;
    });
  });

  readonly rows = computed(() => {
    const start = this.pageIndex() * this.pageSize();
    return this.sorted().slice(start, start + this.pageSize());
  });

  onSearch(value: string): void { this.search.set(value); this.pageIndex.set(0); }
  onTypeFilter(value: string): void { this.typeFilter.set(value); this.pageIndex.set(0); }
  onSort(sort: Sort): void { this.sort.set(sort); }
  onPage(e: PageEvent): void { this.pageIndex.set(e.pageIndex); this.pageSize.set(e.pageSize); }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.http.get<DicomNode[]>('/api/v1/dicom-nodes').subscribe({
      next: nodes => {
        this.nodes.set(nodes.map(n => ({ node: n, status: 'unknown', latency: -1 })));
        this.loading.set(false);
      },
      error: () => {
        this.snackBar.open('Could not load DICOM nodes from Orthanc', 'Dismiss', { panelClass: 'snack-error' });
        this.loading.set(false);
      },
    });
  }

  /** What to enter on a scanner so it can reach this PACS (server address editable by admins). */
  openPacsSettings(): void {
    this.dialog.open(PacsConnectionDialogComponent, { width: '640px', maxWidth: '95vw', autoFocus: false });
  }

  openAddDialog(): void {
    this.dialog.open(AddEditDicomNodeDialogComponent, { width: '560px', data: {} })
      .afterClosed().subscribe((res?: { action: string; node: DicomNode }) => {
        if (res?.action === 'created') {
          this.nodes.update(list => [...list, { node: res.node, status: 'unknown', latency: -1 }]);
        }
      });
  }

  openRemoteSearch(ns: NodeState): void {
    this.dialog.open(RemoteSearchDialogComponent, {
      width: '960px', maxWidth: '100vw', data: { node: ns.node },
    });
  }

  /** e.g. "Send · Worklist · Commit" — what the node may do on our PACS. */
  permissionSummary(n: DicomNode): string {
    const p = n.permissions;
    if (!p) return '';
    const parts = [p.store && 'Send', p.worklist && 'Worklist', p.storageCommitment && 'Commit',
      p.find && 'Search', p.move && 'Move', p.get && 'Get'].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Echo only';
  }

  permissionTooltip(n: DicomNode): string {
    const p = n.permissions;
    if (!p) return '';
    return [
      `Send images: ${p.store ? 'yes' : 'no'}`, `Read worklist: ${p.worklist ? 'yes' : 'no'}`,
      `Storage commitment: ${p.storageCommitment ? 'yes' : 'no'}`, `Search archive: ${p.find ? 'yes' : 'no'}`,
      `Request sends (C-MOVE): ${p.move ? 'yes' : 'no'}`, `Pull (C-GET): ${p.get ? 'yes' : 'no'}`,
    ].join(' | ');
  }

  openEditDialog(ns: NodeState): void {
    this.dialog.open(AddEditDicomNodeDialogComponent, { width: '560px', data: { node: ns.node } })
      .afterClosed().subscribe((res?: { action: string; node: DicomNode }) => {
        if (res?.action === 'updated') {
          this.nodes.update(list => list.map(n =>
            n.node.name === ns.node.name ? { node: res.node, status: 'unknown', latency: -1 } : n));
        }
      });
  }

  delete(ns: NodeState): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: `Remove "${ns.node.name}" (${ns.node.aet}) from the DICOM node list?`, danger: true },
      width: '400px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.http.delete(`/api/v1/dicom-nodes/${ns.node.name}`).subscribe({
        next: () => {
          this.nodes.update(list => list.filter(n => n.node.name !== ns.node.name));
          const last = Math.max(0, Math.ceil(this.filtered().length / this.pageSize()) - 1);
          if (this.pageIndex() > last) this.pageIndex.set(last);
          this.snackBar.open(`Node "${ns.node.name}" removed`, 'OK');
        },
        error: () => this.snackBar.open('Could not remove node', 'Dismiss', { panelClass: 'snack-error' }),
      });
    });
  }

  echo(ns: NodeState): void {
    this.nodes.update(list => list.map(n =>
      n.node.name === ns.node.name ? { ...n, status: 'testing' } : n));

    this.http.post<EchoResult>(`/api/v1/dicom-nodes/${ns.node.name}/echo`, {}).pipe(
      catchError(() => of({ name: ns.node.name, reachable: false, latencyMs: -1,
          message: 'Network error — could not reach Orthanc API' }))
    ).subscribe(result => {
      const status: NodeStatus = result.reachable ? 'online' : 'offline';
      this.nodes.update(list => list.map(n =>
        n.node.name === ns.node.name
          ? { ...n, status, latency: result.latencyMs }
          : n));
      if (result.reachable) {
        this.snackBar.open(`${ns.node.name} responded in ${result.latencyMs} ms`, 'OK', { panelClass: 'snack-success' });
      } else {
        this.snackBar.open(result.message, 'Dismiss', { panelClass: 'snack-error' });
      }
    });
  }

  echoAll(): void {
    this.nodes().forEach(ns => this.echo(ns));
  }

  typeLabel(type: string): string {
    return this.nodeTypes.find(t => t.value === type)?.label ?? type;
  }

  typeIcon(type: string): string {
    return this.nodeTypes.find(t => t.value === type)?.icon ?? 'dns';
  }

  trackByName(_: number, ns: NodeState): string { return ns.node.name; }
}
