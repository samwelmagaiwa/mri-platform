import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Observable, Subject, of, throwError } from 'rxjs';
import { StudyService } from '@mri/core/services/study.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { SendScpDialogComponent } from './exam-dialogs.component';

describe('SendScpDialogComponent', () => {
  let fixture: ComponentFixture<SendScpDialogComponent>;
  let http: HttpTestingController;
  let sendStudy: jasmine.Spy;
  let listSendJobs: jasmine.Spy;

  const job = (status: string, id = 'job-1') => ({ id, nodeName: 'CLV', status, createdAt: '2026-12-28T10:00:00Z', completedAt: null });

  function open(role: 'ADMIN' | 'TECHNICIAN' | 'RADIOLOGIST', lang: 'en' | 'sw' = 'en'): void {
    localStorage.setItem('pp.lang', lang);
    sendStudy = jasmine.createSpy('sendStudy').and.returnValue(of(job('DONE')));
    listSendJobs = jasmine.createSpy('listSendJobs').and.returnValue(of([]));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: StudyService, useValue: { sendStudy, listSendJobs } },
        { provide: PpAuthService, useValue: { hasRole: (...roles: string[]) => roles.includes(role) } },
        { provide: DialogRef, useValue: { close: () => undefined } },
        { provide: DIALOG_DATA, useValue: { exam: { id: 'study-1', patientName: 'DOE^JANE', description: 'CT CHEST' } } },
      ],
    });
    fixture = TestBed.createComponent(SendScpDialogComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const options = () => Array.from(el().querySelectorAll('option')).map((o) => o.textContent?.trim());
  const sendButton = () => el().querySelector<HTMLButtonElement>('button.primary')!;

  afterEach(() => http.verify());

  for (const role of ['TECHNICIAN', 'RADIOLOGIST'] as const) {
    it(`lets a ${role} pick a destination and send, without reading the admin node list`, () => {
      open(role);
      http.expectOne('/api/v1/dicom-nodes/destinations').flush([{ name: 'CLV', location: 'MLG' }, { name: 'WS1', location: null }]);
      fixture.detectChanges();

      expect(options()).toEqual(['CLV (MLG)', 'WS1']);
      sendButton().click();
      expect(sendStudy).toHaveBeenCalledOnceWith('study-1', 'CLV');
    });
  }

  it('shows an administrator the network details, and offers no printer', () => {
    open('ADMIN');
    http.expectOne('/api/v1/dicom-nodes').flush([
      { name: 'FILM', aet: 'PRN', host: '10.0.0.9', port: 104, nodeType: 'PRINTER' },
      { name: 'CLV', aet: 'CLEARVIEW', host: '10.0.0.5', port: 4242, nodeType: 'REMOTE_PACS' },
      { name: 'OLD', aet: 'LEGACY', host: '10.0.0.7', port: 104, nodeType: 'UNKNOWN' },
    ]);
    fixture.detectChanges();

    expect(options()).toEqual(['CLV (CLEARVIEW @ 10.0.0.5:4242)', 'OLD (LEGACY @ 10.0.0.7:104)']);
  });

  it('says so and cannot send when the list is refused', () => {
    open('TECHNICIAN');
    http.expectOne('/api/v1/dicom-nodes/destinations').flush(null, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();

    expect(el().querySelector('[role=alert]')?.textContent).toBeTruthy();
    expect(sendButton().disabled).toBeTrue();
  });

  describe('the outcome of a send', () => {
    const status = () => el().querySelector('[role=status]')?.textContent?.trim() ?? '';
    const alert = () => el().querySelector('[role=alert]')?.textContent?.trim() ?? '';
    const wait = (ms: number) => { tick(ms); fixture.detectChanges(); };

    function send(answer: Observable<unknown>, lang: 'en' | 'sw' = 'en'): void {
      open('TECHNICIAN', lang);
      http.expectOne('/api/v1/dicom-nodes/destinations').flush([{ name: 'CLV', location: null }]);
      fixture.detectChanges();
      sendStudy.and.returnValue(answer);
      sendButton().click();
      fixture.detectChanges();
    }

    it('reports a job that already failed as a failure, and lets the user try again', fakeAsync(() => {
      send(of(job('FAILED')));

      expect(alert()).toContain('Send failed');
      expect(status()).toBe('');
      expect(sendButton().disabled).toBeFalse();
      wait(10_000);
      expect(listSendJobs).not.toHaveBeenCalled();
    }));

    it('follows a queued job until it is delivered, then stops asking', fakeAsync(() => {
      send(of(job('PENDING')));
      expect(status()).toContain('Sending');
      expect(sendButton().disabled).toBeTrue();

      listSendJobs.and.returnValue(of([job('IN_PROGRESS')]));
      wait(2000);
      expect(listSendJobs).toHaveBeenCalledOnceWith('study-1');
      expect(status()).toContain('Sending');

      listSendJobs.and.returnValue(of([job('DONE', 'job-1')]));
      wait(2000);
      expect(status()).toBe('Study sent.');

      wait(10_000);
      expect(listSendJobs).toHaveBeenCalledTimes(2);
    }));

    it('judges its own job, not an earlier one for the same study', fakeAsync(() => {
      send(of(job('PENDING', 'job-2')));

      listSendJobs.and.returnValue(of([job('FAILED', 'job-2'), job('DONE', 'job-1')]));
      wait(2000);

      expect(alert()).toContain('Send failed');
    }));

    it('keeps asking after a status request fails', fakeAsync(() => {
      send(of(job('PENDING')));

      listSendJobs.and.returnValue(throwError(() => new Error('offline')));
      wait(2000);
      listSendJobs.and.returnValue(of([job('DONE')]));
      wait(2000);

      expect(status()).toBe('Study sent.');
    }));

    it('says the send continues, without claiming success, when it takes too long', fakeAsync(() => {
      send(of(job('PENDING')));
      listSendJobs.and.returnValue(of([job('IN_PROGRESS')]));

      wait(5 * 60_000);

      expect(status()).toContain('continues in the background');
      expect(sendButton().disabled).toBeTrue();
      const asked = listSendJobs.calls.count();
      wait(60_000);
      expect(listSendJobs.calls.count()).toBe(asked);
    }));

    it('stops asking once the dialog is closed', fakeAsync(() => {
      send(of(job('PENDING')));

      fixture.destroy();
      tick(10_000);

      expect(listSendJobs).not.toHaveBeenCalled();
    }));

    it('lets the request finish, without polling, when the dialog closes before the answer', fakeAsync(() => {
      const answer = new Subject<unknown>();
      send(answer);

      fixture.destroy();
      expect(answer.observed).toBeTrue();
      answer.next(job('PENDING'));
      tick(10_000);

      expect(listSendJobs).not.toHaveBeenCalled();
    }));

    it('reports a refused request as an error', fakeAsync(() => {
      send(throwError(() => new HttpErrorResponse({ status: 404, error: { message: 'Study not found' } })));

      expect(alert()).toBe('Study not found');
      expect(status()).toBe('');
      expect(sendButton().disabled).toBeFalse();
    }));

    it('speaks Swahili', fakeAsync(() => {
      send(of(job('PENDING')), 'sw');
      expect(status()).toBe('Inatuma…');

      listSendJobs.and.returnValue(of([job('FAILED')]));
      wait(2000);

      expect(alert()).toContain('Kutuma kumeshindikana');
    }));
  });
});
