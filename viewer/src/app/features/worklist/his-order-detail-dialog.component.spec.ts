import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { HisWorklistItem } from '../../core/models/study.model';
import { HisOrderDetailDialogComponent } from './his-order-detail-dialog.component';

/** Synthetic order: no real patient data. */
const ORDER: HisWorklistItem = {
  orderNumber: 'TEST-ORDER-1',
  medicalRecordNumber: 'TEST-MRN-1',
  registrationNumber: '',
  patientName: 'Test Patient',
  ageDisplay: '40 Y',
  sex: 'F',
  orderDate: '2026-01-15',
  orderTime: '09:30:00',
  orderType: 'R',
  serviceName: 'Test service',
  modality: 'MR',
  orderStatus: 'P',
  orderStatusLabel: 'PENDING',
  sequenceNumber: 1,
  testCode: 'T1',
  serviceCode: 'S1',
  department: 'Radiology',
};

describe('HisOrderDetailDialogComponent styles', () => {
  function render(order: Partial<HisWorklistItem> = {}): HTMLElement {
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: { ...ORDER, ...order } },
        { provide: MatDialogRef, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(HisOrderDetailDialogComponent);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  const style = (root: HTMLElement, selector: string) => getComputedStyle(root.querySelector(selector)!);

  it('colours the fixed tiles so their white text can be read', () => {
    const root = render();
    expect(style(root, '.hod-tile--indigo').backgroundColor).toBe('rgb(63, 81, 181)');
    expect(style(root, '.hod-tile:nth-child(2)').backgroundColor).toBe('rgb(50, 126, 189)');
    expect(style(root, '.hod-tile:nth-child(3)').backgroundColor).toBe('rgb(0, 137, 123)');
  });

  const statusColours: [HisWorklistItem['orderStatus'], string][] = [
    ['P', 'rgb(245, 124, 0)'],
    ['A', 'rgb(50, 126, 189)'],
    ['R', 'rgb(56, 142, 60)'],
    ['V', 'rgb(0, 137, 123)'],
    ['C', 'rgb(120, 132, 158)'],
  ];
  for (const [orderStatus, colour] of statusColours) {
    it(`colours the status tile for order status ${orderStatus}`, () => {
      const root = render({ orderStatus });
      expect(style(root, '.hod-tile:nth-child(4)').backgroundColor).toBe(colour);
    });
  }

  it('stacks each tile value above its label', () => {
    const root = render();
    expect(style(root, '.hod-tile__value').display).toBe('block');
    expect(style(root, '.hod-tile__label').display).toBe('block');
  });

  it('shows the modality chip as indigo text on white', () => {
    const chip = style(render(), '.hod-chip--modality');
    expect(chip.color).toBe('rgb(40, 53, 147)');
    expect(chip.backgroundColor).toBe('rgb(255, 255, 255)');
  });
});
