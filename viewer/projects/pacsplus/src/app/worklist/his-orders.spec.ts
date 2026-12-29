import type { HisOrderStatusLabel, HisWorklistItem } from '@mri/core/models/study.model';
import { byPatientName, hasHisReport } from './his-orders';

const order = (patientName: string, more: Partial<HisWorklistItem> = {}): HisWorklistItem => ({
  orderNumber: 'A-1', medicalRecordNumber: 'M1', registrationNumber: '', patientName, ageDisplay: '', sex: 'F',
  orderDate: '2026-12-01', orderTime: '08:00:00', orderType: 'R', serviceName: 'CT', modality: 'CT', orderStatus: 'P',
  orderStatusLabel: 'PENDING', sequenceNumber: 1, testCode: 'T1', serviceCode: '', department: '', ...more,
});

describe('HIS orders', () => {
  it('lists patients from A to Z whatever the case, and a nameless order last', () => {
    const sorted = [order('zulu'), order(''), order('Asha'), order('baraka')].sort(byPatientName);
    expect(sorted.map((o) => o.patientName)).toEqual(['Asha', 'baraka', 'zulu', '']);
  });

  it('keeps one patient together: newest day first, then in the order to be done', () => {
    const sorted = [
      order('Asha', { orderNumber: 'old', orderDate: '2026-11-30' }),
      order('Asha', { orderNumber: 'second', sequenceNumber: 2 }),
      order('Asha', { orderNumber: 'namesake', medicalRecordNumber: 'M2' }),
      order('Asha', { orderNumber: 'first' }),
    ].sort(byPatientName);
    expect(sorted.map((o) => o.orderNumber)).toEqual(['first', 'second', 'old', 'namesake']);
  });

  it('offers a report only for a reported or verified order', () => {
    const offered = (['PENDING', 'ACCEPTED', 'REPORTED', 'VERIFIED', 'CANCELLED', 'SAVED'] as HisOrderStatusLabel[])
      .filter((s) => hasHisReport(order('A', { orderStatusLabel: s })));
    expect(offered).toEqual(['REPORTED', 'VERIFIED']);
  });
});
