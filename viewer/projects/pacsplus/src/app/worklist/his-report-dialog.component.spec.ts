import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Observable, of, throwError } from 'rxjs';
import type { HisReportAnswer } from '@mri/core/models/study.model';
import { StudyService } from '@mri/core/services/study.service';
import { HisReportDialogComponent } from './his-report-dialog.component';

describe('HisReportDialogComponent', () => {
  let fixture: ComponentFixture<HisReportDialogComponent>;
  let getHisReport: jasmine.Spy;

  const order = { orderNumber: 'A-1', testCode: 'T1', orderDate: '2026-12-01', patientName: 'Asha Testpatient', medicalRecordNumber: 'M1', serviceName: 'CT CHEST' };
  const report = { findings: '<b>Clear</b>', impression: 'Normal', reportedBy: 'Dr One', reportedAt: '2026-12-01T10:30:00', verifiedBy: null, verifiedAt: null, verified: false };

  async function open(answer: Observable<HisReportAnswer>): Promise<HTMLElement> {
    localStorage.setItem('pp.lang', 'en');
    getHisReport = jasmine.createSpy('getHisReport').and.returnValue(answer);
    TestBed.configureTestingModule({
      providers: [
        { provide: StudyService, useValue: { getHisReport } },
        { provide: DialogRef, useValue: { close: () => undefined } },
        { provide: DIALOG_DATA, useValue: { order } },
      ],
    });
    fixture = TestBed.createComponent(HisReportDialogComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const problem = (el: HTMLElement) => el.querySelector('.problem')?.textContent?.trim();

  it('asks for the report of that order and shows it as text, marked preliminary', async () => {
    const el = await open(of({ state: 'AVAILABLE', report }));

    expect(getHisReport).toHaveBeenCalledOnceWith('A-1', 'T1', '2026-12-01');
    expect(el.querySelector('.rtext')?.textContent).toBe('<b>Clear</b>');
    expect(el.querySelector('.rtext b')).toBeNull();
    expect(el.textContent).toContain('Normal');
    expect(el.querySelector('.draft')).not.toBeNull();
  });

  it('does not mark a verified report as preliminary', async () => {
    const el = await open(of({ state: 'AVAILABLE', report: { ...report, verified: true, verifiedBy: 'Dr Two' } }));

    expect(el.querySelector('.draft')).toBeNull();
    expect(el.textContent).toContain('Verified by Dr Two');
  });

  it('says that the report service is not connected yet', async () => {
    const el = await open(of({ state: 'NOT_CONNECTED', report: null }));

    expect(problem(el)).toContain('has not been connected');
    expect(el.querySelector('.rtext')).toBeNull();
    expect(el.textContent).not.toContain('Try again');
  });

  it('offers to try again when the HIS did not answer', async () => {
    const el = await open(of({ state: 'UNREACHABLE', report: null }));

    expect(el.textContent).toContain('Try again');
  });

  it('tells apart a server too old to show reports', async () => {
    const el = await open(throwError(() => new HttpErrorResponse({ status: 404 })));

    expect(problem(el)).toContain('cannot show HIS reports yet');
  });
});
