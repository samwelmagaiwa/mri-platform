import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { AddEditDicomNodeDialogComponent } from './add-edit-dicom-node-dialog.component';
import { DicomNode } from './dicom-nodes.component';

const clv: DicomNode = {
  name: 'CLV', aet: 'SERVERAE', host: '10.0.0.5', port: 104, manufacturer: 'Generic', nodeType: 'REMOTE_PACS',
  permissions: { store: true, worklist: false, find: true, move: true, get: true, storageCommitment: true },
  streamPort: 1000,
};

describe('AddEditDicomNodeDialogComponent image streaming port', () => {
  function open(node: DicomNode) {
    TestBed.configureTestingModule({
      imports: [AddEditDicomNodeDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: MAT_DIALOG_DATA, useValue: { node } }, { provide: MatDialogRef, useValue: { close: () => {} } }],
    });
    const fixture = TestBed.createComponent(AddEditDicomNodeDialogComponent);
    fixture.detectChanges();
    return { dialog: fixture.componentInstance, http: TestBed.inject(HttpTestingController) };
  }

  function sent(dialog: AddEditDicomNodeDialogComponent, http: HttpTestingController): unknown {
    dialog.submit();
    return (http.expectOne('/api/v1/dicom-nodes/CLV').request.body as { streamPort: number }).streamPort;
  }

  it('sends the stored port back', () => {
    const { dialog, http } = open(clv);
    expect(sent(dialog, http)).toBe(1000);
  });

  it('clears it when the field is emptied', () => {
    const { dialog, http } = open(clv);
    dialog.form.controls.streamPort.setValue(null);
    expect(sent(dialog, http)).toBe(0);
  });

  it('clears it for a kind of node that studies are not retrieved from', () => {
    const { dialog, http } = open(clv);
    dialog.form.controls.nodeType.setValue('CT_SCANNER');
    dialog.applyTypeDefaults();
    expect(sent(dialog, http)).toBe(0);
  });
});
