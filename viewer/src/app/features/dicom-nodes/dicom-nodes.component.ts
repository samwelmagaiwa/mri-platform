import {
  Component,
  OnInit,
  inject,
  signal,
  computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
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
import { catchError, of } from 'rxjs';

export interface DicomNode {
  name: string;
  aet: string;
  host: string;
  port: number;
  manufacturer: string | null;
  nodeType: 'SCANNER' | 'REMOTE_PACS' | 'PRINTER' | 'WORKSTATION';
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
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatButtonModule,
    MatIconModule,
    MatInputModule,
    MatFormFieldModule,
    MatSelectModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    MatToolbarModule,
    MatButtonToggleModule,
    MatProgressBarModule,
    MatSortModule,
    MatPaginatorModule,
  ],
  templateUrl: './dicom-nodes.component.html',
  styleUrl: './dicom-nodes.component.scss',
})
export class DicomNodesComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly snackBar = inject(MatSnackBar);

  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly nodes = signal<NodeState[]>([]);
  readonly mode = signal<PanelMode>('list');
  readonly editingName = signal<string | null>(null);

  readonly nodeTypes = [
    { value: 'SCANNER',     label: 'MRI / CT Scanner', icon: 'sensors' },
    { value: 'REMOTE_PACS', label: 'Remote PACS',       icon: 'dns' },
    { value: 'PRINTER',     label: 'DICOM Printer',     icon: 'print' },
    { value: 'WORKSTATION', label: 'Workstation',        icon: 'desktop_windows' },
  ];

  readonly manufacturers = [
    'Siemens Healthineers',
    'GE HealthCare',
    'Philips Healthcare',
    'Canon Medical',
    'Hitachi Medical',
    'Fujifilm',
    'Agfa HealthCare',
    'Carestream Health',
    'Generic',
  ];

  readonly form = this.fb.nonNullable.group({
    name:         ['', [Validators.required, Validators.maxLength(64),
                        Validators.pattern(/^[A-Za-z0-9_-]+$/)]],
    aet:          ['', [Validators.required, Validators.maxLength(16)]],
    host:         ['', [Validators.required, Validators.maxLength(255)]],
    port:         [104, [Validators.required, Validators.min(1), Validators.max(65535)]],
    manufacturer: ['Generic'],
    nodeType:     ['SCANNER' as string, Validators.required],
  });

  readonly isEditing = computed(() => this.mode() === 'edit');
  readonly showForm  = computed(() => this.mode() !== 'list');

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
    for (const t of this.nodeTypes) {
      counts[t.value] = this.nodes().filter(n => n.node.nodeType === t.value).length;
    }
    return counts;
  });

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const type = this.typeFilter();
    return this.nodes().filter(ns => {
      if (type !== 'ALL' && ns.node.nodeType !== type) return false;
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

  openAdd(): void {
    this.form.reset({
      name: '', aet: '', host: '', port: 104, manufacturer: 'Generic', nodeType: 'SCANNER',
    });
    this.editingName.set(null);
    this.mode.set('add');
  }

  openEdit(ns: NodeState): void {
    this.form.reset({
      name:         ns.node.name,
      aet:          ns.node.aet,
      host:         ns.node.host,
      port:         ns.node.port,
      manufacturer: ns.node.manufacturer ?? 'Generic',
      nodeType:     ns.node.nodeType,
    });
    this.editingName.set(ns.node.name);
    this.mode.set('edit');
  }

  cancelForm(): void {
    this.mode.set('list');
    this.editingName.set(null);
  }

  save(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true);
    const v = this.form.getRawValue();
    const payload = { ...v, port: Number(v.port) };
    const req$ = this.isEditing()
      ? this.http.put<DicomNode>(`/api/v1/dicom-nodes/${this.editingName()}`, payload)
      : this.http.post<DicomNode>('/api/v1/dicom-nodes', payload);

    req$.subscribe({
      next: saved => {
        if (this.isEditing()) {
          this.nodes.update(list => list.map(ns =>
            ns.node.name === this.editingName()
              ? { node: saved, status: 'unknown', latency: -1 }
              : ns));
          this.snackBar.open(`Node "${saved.name}" updated`, 'OK', { panelClass: 'snack-success' });
        } else {
          this.nodes.update(list => [...list, { node: saved, status: 'unknown', latency: -1 }]);
          this.snackBar.open(`Node "${saved.name}" added`, 'OK', { panelClass: 'snack-success' });
        }
        this.saving.set(false);
        this.mode.set('list');
        this.editingName.set(null);
      },
      error: err => {
        this.snackBar.open(err.error?.message ?? 'Failed to save node', 'Dismiss', { panelClass: 'snack-error' });
        this.saving.set(false);
      },
    });
  }

  delete(ns: NodeState): void {
    if (!confirm(`Remove "${ns.node.name}" (${ns.node.aet}) from the DICOM node list?`)) return;
    this.http.delete(`/api/v1/dicom-nodes/${ns.node.name}`).subscribe({
      next: () => {
        this.nodes.update(list => list.filter(n => n.node.name !== ns.node.name));
        const last = Math.max(0, Math.ceil(this.filtered().length / this.pageSize()) - 1);
        if (this.pageIndex() > last) this.pageIndex.set(last);
        this.snackBar.open(`Node "${ns.node.name}" removed`, 'OK');
      },
      error: () => this.snackBar.open('Could not remove node', 'Dismiss', { panelClass: 'snack-error' }),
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

  fieldError(field: string): string {
    const ctrl = this.form.get(field);
    if (!ctrl?.touched || !ctrl.errors) return '';
    if (ctrl.errors['required']) return 'Required';
    if (ctrl.errors['maxlength']) return `Max ${ctrl.errors['maxlength'].requiredLength} characters`;
    if (ctrl.errors['min']) return `Min value is ${ctrl.errors['min'].min}`;
    if (ctrl.errors['max']) return `Max value is ${ctrl.errors['max'].max}`;
    if (ctrl.errors['pattern']) return 'Only letters, digits, hyphens and underscores allowed';
    return 'Invalid';
  }
}
