import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { HttpClient } from '@angular/common/http';
import { DicomNode, DicomNodePermissions, DicomNodeType } from './dicom-nodes.component';

export interface DicomNodeDialogData {
  node?: DicomNode;
}

/** Least-privilege defaults per node type — mirrors the API's DicomNodeType. */
const SCANNER_DEFAULTS: DicomNodePermissions =
  { store: true, worklist: true, find: false, move: false, get: false, storageCommitment: true };

const TYPE_DEFAULTS: Record<DicomNodeType, DicomNodePermissions> = {
  SCANNER:     SCANNER_DEFAULTS,
  MRI_SCANNER: SCANNER_DEFAULTS,
  CT_SCANNER:  SCANNER_DEFAULTS,
  US_SCANNER:  SCANNER_DEFAULTS,
  CR_SCANNER:  SCANNER_DEFAULTS,
  MG_SCANNER:  SCANNER_DEFAULTS,
  XA_SCANNER:  SCANNER_DEFAULTS,
  RF_SCANNER:  SCANNER_DEFAULTS,
  NM_SCANNER:  SCANNER_DEFAULTS,
  REMOTE_PACS: { store: true,  worklist: false, find: true,  move: true,  get: true,  storageCommitment: true },
  WORKSTATION: { store: true,  worklist: false, find: true,  move: true,  get: true,  storageCommitment: false },
  PRINTER:     { store: false, worklist: false, find: false, move: false, get: false, storageCommitment: false },
};

const PERMISSION_LABELS: { key: keyof DicomNodePermissions; label: string; hint: string }[] = [
  { key: 'store', label: 'Send images to our PACS', hint: 'C-STORE' },
  { key: 'worklist', label: 'Read the scanner worklist', hint: 'Modality Worklist' },
  { key: 'storageCommitment', label: 'Ask us to confirm images are stored', hint: 'Storage Commitment' },
  { key: 'find', label: 'Search our archive', hint: 'C-FIND' },
  { key: 'move', label: 'Ask us to send studies', hint: 'C-MOVE' },
  { key: 'get', label: 'Pull studies from us', hint: 'C-GET' },
];

@Component({
    selector: 'app-add-edit-dicom-node-dialog',
    imports: [
        ReactiveFormsModule,
        MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule,
        MatProgressSpinnerModule, MatSelectModule, MatSlideToggleModule,
    ],
    template: `
    <div class="dlg-header">
      <mat-icon>{{ isEdit ? 'edit' : 'add_circle' }}</mat-icon>
      <h2 mat-dialog-title>{{ isEdit ? 'Edit DICOM Node' : 'Add DICOM Node' }}</h2>
    </div>
    <mat-dialog-content>
      <form [formGroup]="form" class="dlg-form" id="nodeForm" (ngSubmit)="submit()">
        <div class="form-row">
          <mat-form-field subscriptSizing="dynamic" appearance="outline">
            <mat-label>Node name</mat-label>
            <mat-icon matPrefix>label</mat-icon>
            <input matInput formControlName="name" placeholder="SIEMENS_AVANTO_1" autocomplete="off">
            <mat-hint>Letters, digits, hyphens, underscores</mat-hint>
            @if (fieldError('name')) { <mat-error>{{ fieldError('name') }}</mat-error> }
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Node type</mat-label>
            <mat-select formControlName="nodeType" (selectionChange)="applyTypeDefaults()">
              @for (group of nodeTypeGroups; track group.label) {
                <mat-optgroup [label]="group.label">
                  @for (t of group.types; track t.value) {
                    <mat-option [value]="t.value">{{ t.label }}</mat-option>
                  }
                </mat-optgroup>
              }
            </mat-select>
          </mat-form-field>
        </div>
        <div class="form-row">
          <mat-form-field subscriptSizing="dynamic" appearance="outline">
            <mat-label>AE Title</mat-label>
            <mat-icon matPrefix>tag</mat-icon>
            <input matInput formControlName="aet" placeholder="SIEMENS_AET" autocomplete="off">
            <mat-hint>Exactly as set on the device — case-sensitive, max 16</mat-hint>
            @if (fieldError('aet')) { <mat-error>{{ fieldError('aet') }}</mat-error> }
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Manufacturer</mat-label>
            <mat-select formControlName="manufacturer">
              @for (m of manufacturers; track m) {
                <mat-option [value]="m">{{ m }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>
        <div class="form-row">
          <mat-form-field subscriptSizing="dynamic" appearance="outline" class="host-field">
            <mat-label>Hostname / IP</mat-label>
            <mat-icon matPrefix>router</mat-icon>
            <input matInput formControlName="host" placeholder="192.168.1.100" autocomplete="off">
            <mat-hint>Images are accepted only from this address</mat-hint>
            @if (fieldError('host')) { <mat-error>{{ fieldError('host') }}</mat-error> }
          </mat-form-field>
          <mat-form-field appearance="outline" class="port-field">
            <mat-label>Port</mat-label>
            <input matInput formControlName="port" type="number" placeholder="104" autocomplete="off">
            @if (fieldError('port')) { <mat-error>{{ fieldError('port') }}</mat-error> }
          </mat-form-field>
        </div>
        @if (retrievable) {
          <mat-form-field subscriptSizing="dynamic" appearance="outline">
            <mat-label>Image streaming port (optional)</mat-label>
            <mat-icon matPrefix>cloud_download</mat-icon>
            <input matInput formControlName="streamPort" type="number" placeholder="1000" autocomplete="off">
            <mat-hint>ClearCanvas: 1000. Empty: studies are retrieved with C-MOVE</mat-hint>
            @if (fieldError('streamPort')) { <mat-error>{{ fieldError('streamPort') }}</mat-error> }
          </mat-form-field>
        }

        <fieldset class="perms" formGroupName="permissions">
          <legend>What this node may do on our PACS</legend>
@for (p of permissionLabels; track p.key) {
            <mat-slide-toggle [formControlName]="p.key" (change)="permissionsTouched = true">
              {{ p.label }} <span class="perm-code">{{ p.hint }}</span>
            </mat-slide-toggle>
          }
        </fieldset>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close [disabled]="saving()">Cancel</button>
      <button mat-flat-button color="primary" form="nodeForm" type="submit" [disabled]="form.invalid || saving()">
        @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>save</mat-icon> }
        {{ isEdit ? 'Update Node' : 'Add Node' }}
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
    mat-dialog-content { padding: 16px 24px !important; width: min(560px, 100%); }
    .dlg-form { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; }
    .form-row { display: flex; gap: 12px; }
    .form-row mat-form-field { flex: 1; min-width: 0; }
    .host-field { flex: 2 !important; }
    .port-field { flex: 1 !important; }
    .perms {
      border: 1px solid #e0e6ef; border-radius: 6px; padding: 8px 14px 12px; margin: 10px 0 0;
      display: flex; flex-direction: column; gap: 8px;
      legend { font-weight: 600; color: #37474f; padding: 0 6px; font-size: .9rem; }
    }
.perm-code { color: #90a4ae; font-size: .75rem; margin-left: 4px; }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
    @media (max-width: 600px) {
      .form-row { flex-direction: column; gap: 0; }
      mat-dialog-content { padding: 12px 16px !important; }
    }
  `]
})
export class AddEditDicomNodeDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly ref = inject(MatDialogRef<AddEditDicomNodeDialogComponent>);
  private readonly data: DicomNodeDialogData = inject(MAT_DIALOG_DATA) ?? {};
  private readonly http = inject(HttpClient);
  private readonly snackBar = inject(MatSnackBar);

  readonly saving = signal(false);
  readonly isEdit = !!this.data.node;
  readonly permissionLabels = PERMISSION_LABELS;
  /** Once the admin changes a switch, changing the node type no longer overwrites it. */
  permissionsTouched = this.isEdit;

  readonly nodeTypeGroups: { label: string; types: { value: DicomNodeType; label: string }[] }[] = [
    {
      label: 'Scanners',
      types: [
        { value: 'MRI_SCANNER', label: 'MRI Scanner' },
        { value: 'CT_SCANNER',  label: 'CT Scanner' },
        { value: 'US_SCANNER',  label: 'Ultrasound' },
        { value: 'CR_SCANNER',  label: 'X-Ray / CR' },
        { value: 'MG_SCANNER',  label: 'Mammography' },
        { value: 'XA_SCANNER',  label: 'X-Ray Angiography' },
        { value: 'RF_SCANNER',  label: 'Fluoroscopy' },
        { value: 'NM_SCANNER',  label: 'Nuclear Medicine' },
        { value: 'SCANNER',     label: 'Generic Scanner' },
      ],
    },
    {
      label: 'Infrastructure',
      types: [
        { value: 'REMOTE_PACS', label: 'Remote PACS' },
        { value: 'WORKSTATION', label: 'Workstation' },
        { value: 'PRINTER',     label: 'DICOM Printer' },
      ],
    },
  ];

  readonly manufacturers = [
    'Siemens Healthineers', 'GE HealthCare', 'Philips Healthcare',
    'Canon Medical', 'Hitachi Medical', 'Fujifilm',
    'Agfa HealthCare', 'Carestream Health', 'Generic',
  ];

  private readonly initialType: DicomNodeType =
    (this.data.node?.nodeType && this.data.node.nodeType in TYPE_DEFAULTS
      ? this.data.node.nodeType : 'MRI_SCANNER') as DicomNodeType;
  private readonly initialPerms = this.data.node?.permissions ?? TYPE_DEFAULTS[this.initialType];

  readonly form = this.fb.nonNullable.group({
    name:         [this.data.node?.name ?? '', [Validators.required, Validators.maxLength(64),
                   Validators.pattern(/^[A-Za-z0-9_-]+$/)]],
    aet:          [this.data.node?.aet ?? '', [Validators.required, Validators.maxLength(16),
                   Validators.pattern(/^[\x21-\x5B\x5D-\x7E]([\x20-\x5B\x5D-\x7E]*[\x21-\x5B\x5D-\x7E])?$/)]],
    host:         [this.data.node?.host ?? '', [Validators.required, Validators.maxLength(253),
                   Validators.pattern(/^[A-Za-z0-9.:-]+$/)]],
    port:         [this.data.node?.port ?? 104, [Validators.required, Validators.min(1), Validators.max(65535)]],
    streamPort:   this.fb.control<number | null>(this.data.node?.streamPort ?? null,
                   [Validators.min(1), Validators.max(65535)]),
    manufacturer: [this.data.node?.manufacturer ?? 'Generic'],
    nodeType:     [this.initialType, Validators.required],
    permissions:  this.fb.nonNullable.group({ ...this.initialPerms }),
  });

  /** Studies can be retrieved from this kind of node, so it may have an image streaming service. */
  get retrievable(): boolean {
    const type = this.form.controls.nodeType.value;
    return type === 'REMOTE_PACS' || type === 'WORKSTATION';
  }

  applyTypeDefaults(): void {
    if (!this.retrievable) this.form.controls.streamPort.reset(null);
    if (this.permissionsTouched) return;
    this.form.controls.permissions.setValue({ ...TYPE_DEFAULTS[this.form.controls.nodeType.value] });
  }

  fieldError(field: string): string {
    const ctrl = this.form.get(field);
    if (!ctrl?.touched || !ctrl.errors) return '';
    if (ctrl.errors['required']) return 'Required';
    if (ctrl.errors['maxlength']) return `Max ${ctrl.errors['maxlength'].requiredLength} characters`;
    if (ctrl.errors['min']) return `Min value is ${ctrl.errors['min'].min}`;
    if (ctrl.errors['max']) return `Max value is ${ctrl.errors['max'].max}`;
    if (ctrl.errors['pattern']) {
      return field === 'aet' ? 'Printable characters, no backslash or leading/trailing space'
        : field === 'host' ? 'IP address or host name' : 'Only letters, digits, hyphens and underscores';
    }
    return 'Invalid';
  }

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true);
    const v = this.form.getRawValue();
    const p = v.permissions;
    const payload = {
      name: v.name, aet: v.aet.trim(), host: v.host.trim(), port: Number(v.port),
      manufacturer: v.manufacturer, nodeType: v.nodeType,
      allowStore: p.store, allowWorklist: p.worklist, allowFind: p.find, allowMove: p.move,
      allowGet: p.get, allowStorageCommitment: p.storageCommitment,
      // 0 clears it; leaving it out would keep what is stored.
      streamPort: this.retrievable ? Number(v.streamPort ?? 0) : 0,
    };
    const req$ = this.isEdit
      ? this.http.put<DicomNode>(`/api/v1/dicom-nodes/${encodeURIComponent(this.data.node!.name)}`, payload)
      : this.http.post<DicomNode>('/api/v1/dicom-nodes', payload);

    req$.subscribe({
      next: (saved) => {
        const action = this.isEdit ? 'updated' : 'created';
        this.snackBar.open(`Node "${saved.name}" ${action}`, 'OK', { panelClass: 'snack-success' });
        this.ref.close({ action, node: saved });
      },
      error: (err: { error?: { error?: string; fields?: Record<string, string> } }) => {
        const fields = err.error?.fields
          ? Object.entries(err.error.fields).map(([f, m]) => `${f}: ${m}`).join('; ') : '';
        this.snackBar.open(fields || err.error?.error || 'Failed to save node',
          'Dismiss', { panelClass: 'snack-error' });
        this.saving.set(false);
      },
    });
  }
}
