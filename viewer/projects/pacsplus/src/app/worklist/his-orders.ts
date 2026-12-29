import type { HisWorklistItem } from '@mri/core/models/study.model';

const names = new Intl.Collator(undefined, { sensitivity: 'base' });

/**
 * Orders by patient name, A to Z (an order without a name goes last). One patient's orders stay together: the newest day
 * first and, within a day, in the order they are to be done.
 */
export function byPatientName(a: HisWorklistItem, b: HisWorklistItem): number {
  return Number(!a.patientName) - Number(!b.patientName)
    || names.compare(a.patientName, b.patientName)
    || names.compare(a.medicalRecordNumber ?? '', b.medicalRecordNumber ?? '')
    || (b.orderDate ?? '').localeCompare(a.orderDate ?? '')
    || a.sequenceNumber - b.sequenceNumber
    || (a.orderTime ?? '').localeCompare(b.orderTime ?? '');
}

/** Whether the HIS says there is a report to read: reported, or reported and verified since. */
export function hasHisReport(order: HisWorklistItem): boolean {
  return order.orderStatusLabel === 'REPORTED' || order.orderStatusLabel === 'VERIFIED';
}
