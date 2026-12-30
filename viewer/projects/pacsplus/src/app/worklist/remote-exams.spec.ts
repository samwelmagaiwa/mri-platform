import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { RemoteStudy } from '../dicom-servers/dicom-servers.api';
import { PpAuthService } from '../core/auth/pp-auth.service';
import type { ExamRow } from './exam.model';
import { RemoteExams, RetrieveFailed } from './remote-exams.service';
import { RemoteFilters, RemotePlan, dateWindows, mergeRows, planRemote, isAway, remoteMatches, toRemoteRow } from './remote-exams';

const NONE: RemoteFilters = {
  patientId: '', patientName: '', accession: '', modality: '', studyDesc: '', search: '', report: '', priority: '', dept: '',
};
const study = (over: Partial<RemoteStudy> = {}): RemoteStudy => ({
  studyInstanceUid: '1.2.3', patientId: 'PID-1', patientName: 'JUMA^ASHA', studyDate: '20261229', studyDescription: 'CHEST PA',
  accessionNumber: 'ACC1', modalitiesInStudy: 'CR', alreadyInPacs: false, studyTime: '101530', patientSex: 'F',
  patientBirthDate: '19900102', seriesCount: 1, imageCount: 2, studyId: null, ...over,
});
const row = (over: Partial<RemoteStudy> = {}): ExamRow => toRemoteRow('ARCHIVE', study(over))!;
const local = (uid: string, receivedAt: string, id = `local-${uid}`): ExamRow => ({
  id, orthancId: 'o', studyInstanceUid: uid, patientId: 'PID-9', patientName: 'ALI^SAID', studyDate: null, description: null,
  modality: 'MR', status: 'RECEIVED', priority: 'ROUTINE', seriesCount: 1, imageCount: 1, receivedAt,
});

describe('another server\'s studies', () => {
  it('covers a date range in stretches of at most 31 days, newest first', () => {
    expect(dateWindows('2026-11-29', '2026-12-29', '2026-12-29')).toEqual(['20261129-20261229']);
    expect(dateWindows('2026-10-01', '2026-12-29', '2026-12-29')).toEqual(['20261129-20261229', '20261029-20261128', '20261001-20261028']);
    expect(dateWindows('2026-12-29', '2026-12-29', '2026-12-29')).toEqual(['20261229']);
    expect(dateWindows(undefined, '2026-12-29', '2026-12-29')).toEqual(['-20261229']);
    expect(dateWindows('2027-01-05', undefined, '2026-12-29')).toEqual(['20270105-']);
    expect(dateWindows(undefined, undefined, '2026-12-29')).toEqual([]);
  });

  it('does not ask for centuries while a year is half typed', () => {
    expect(dateWindows('0002-01-01', '2026-12-29', '2026-12-29').length).toBeLessThan(600);
  });

  it('sends only the dates and modality when there is a date range', () => {
    const plan = planRemote({ ...NONE, patientName: 'juma', modality: 'CT' }, { fromDate: '2026-12-29', toDate: '2026-12-29' }, '2026-12-29');
    expect(plan.queries).toEqual([{ studyDate: '20261229', modality: 'CT' }]);
  });

  it('asks by patient when there is no date range, and says when there is nothing to ask by', () => {
    expect(planRemote({ ...NONE, patientId: 'PID\\1' }, {}, '2026-12-29').queries)
      .toEqual([{ patientId: '*PID1*', patientName: undefined, accessionNumber: undefined, modality: undefined }]);
    expect(planRemote({ ...NONE, search: 'juma' }, {}, '2026-12-29').queries)
      .toEqual([{ patientName: '*juma*', modality: undefined }, { patientId: '*juma*', modality: undefined }]);
    expect(planRemote({ ...NONE, modality: 'CT' }, {}, '2026-12-29')).toEqual({ queries: [], reason: 'noCriterion' });
  });

  it('asks nothing for filters that only the platform can answer', () => {
    const dates = { fromDate: '2026-12-29', toDate: '2026-12-29' };
    expect(planRemote({ ...NONE, priority: 'STAT' }, dates, '2026-12-29').reason).toBe('filters');
    expect(planRemote({ ...NONE, report: 'REPORTED' }, dates, '2026-12-29').reason).toBe('filters');
    expect(planRemote({ ...NONE, report: 'PROCESSING,RECEIVED,ASSIGNED' }, dates, '2026-12-29').queries.length).toBe(1);
  });

  it('makes a row with the study\'s own date and time, and none without a UID', () => {
    const made = row({ modalitiesInStudy: 'CT\\SR' });
    expect(made.id).toBe('remote:ARCHIVE:1.2.3');
    expect(made.receivedAt).toBe('2026-12-29T10:15:30');
    expect(made.modality).toBe('CT/SR');
    expect(made.remote).toEqual({ server: 'ARCHIVE', uid: '1.2.3', sex: 'F', birthDate: '19900102', accession: 'ACC1', studyId: null });
    expect(row({ studyDate: null, studyTime: null }).receivedAt).toBe('');
    expect(toRemoteRow('ARCHIVE', study({ studyInstanceUid: null }))).toBeNull();
  });

  it('treats a study the platform holds as its exam, with its identifier and report state', () => {
    const held = row({ alreadyInPacs: true, studyId: 'ours', status: 'REPORTED', priority: 'STAT' });
    expect(held.id).toBe('ours');
    expect(held.status).toBe('REPORTED');
    expect(held.priority).toBe('STAT');
    expect(isAway(held)).toBeFalse();
    expect(isAway(row())).toBeTrue();
    expect(mergeRows([local('1.2.3', '2026-12-29T09:00:00', 'ours')], [held], []).length).toBe(1);
  });

  it('applies the patient, description, modality and search filters here', () => {
    const made = row();
    expect(remoteMatches(made, { ...NONE, patientName: 'asha', search: 'acc1', modality: 'CR', studyDesc: 'chest' })).toBeTrue();
    expect(remoteMatches(made, { ...NONE, search: 'juma asha' })).toBeTrue();
    expect(remoteMatches(made, { ...NONE, modality: 'MR' })).toBeFalse();
    expect(remoteMatches(made, { ...NONE, search: 'nobody' })).toBeFalse();
  });

  it('lists a study once, as the platform\'s exam when it has one, in the chosen order', () => {
    const mine = local('1.2.3', '2026-12-29T09:00:00');
    const newer = row({ studyInstanceUid: '9.9', studyTime: '235900' });
    const older = row({ studyInstanceUid: '8.8', studyDate: '20261201' });
    const merged = mergeRows([mine], [row(), older, newer], [{ field: 'receivedAt', dir: 'desc' }]);
    expect(merged.map((r) => r.studyInstanceUid)).toEqual(['9.9', '1.2.3', '8.8']);
    expect(merged[1]).toBe(mine);
  });

  it('leaves the platform\'s own order alone when no other server has anything', () => {
    const rows = [local('2', '2026-01-01T00:00:00'), local('1', '2026-12-01T00:00:00')];
    expect(mergeRows(rows, [], [{ field: 'receivedAt', dir: 'desc' }])).toBe(rows);
  });
});

describe('RemoteExams', () => {
  let service: RemoteExams;
  let http: HttpTestingController;
  const plan: RemotePlan = { queries: [{ studyDate: '20261229' }], reason: '' };
  const tick = () => new Promise((resolve) => setTimeout(resolve));

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [RemoteExams, provideHttpClient(), provideHttpClientTesting(),
        { provide: PpAuthService, useValue: { hasRole: () => false } }],
    });
    service = TestBed.inject(RemoteExams);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function searched(studies: RemoteStudy[] = [study()]): Promise<void> {
    const done = service.search(plan, false);
    http.expectOne('/api/v1/dicom-nodes/sources').flush([
      { name: 'ARCHIVE', location: 'SITE', autoSearch: true }, { name: 'OTHER', location: null, autoSearch: false },
    ]);
    await tick();
    http.expectOne('/api/v1/dicom-nodes/ARCHIVE/query').flush(studies);
    await done;
  }

  it('searches the servers marked for automatic search, and does not ask the same thing twice', async () => {
    await searched();
    expect(service.rows().map((r) => r.studyInstanceUid)).toEqual(['1.2.3']);
    expect(service.searching()).toBeNull();

    await service.search(plan, false); // verify() fails if this asked anything
  });

  it('asks the newest question when another is put while the servers are still being read', async () => {
    const first = service.search(plan, false);
    const second = service.search({ queries: [{ studyDate: '20261228' }], reason: '' }, false);
    const reads = http.match('/api/v1/dicom-nodes/sources');
    expect(reads.length).toBe(2);
    for (const read of reads) read.flush([{ name: 'ARCHIVE', location: null, autoSearch: true }]);
    await tick();
    const query = http.expectOne('/api/v1/dicom-nodes/ARCHIVE/query');
    expect(query.request.body).toEqual({ studyDate: '20261228' });
    query.flush([]);
    await Promise.all([first, second]);
  });

  it('says which server failed, and asks again next time', async () => {
    const done = service.search(plan, false);
    http.expectOne('/api/v1/dicom-nodes/sources').flush([{ name: 'ARCHIVE', location: null, autoSearch: true }]);
    await tick();
    http.expectOne('/api/v1/dicom-nodes/ARCHIVE/query').flush({ message: 'did not answer' }, { status: 502, statusText: 'Bad Gateway' });
    await done;
    expect(service.problems().join()).toContain('ARCHIVE');
    expect(service.searching()).toBeNull();

    const again = service.search(plan, false);
    await tick();
    http.expectOne('/api/v1/dicom-nodes/ARCHIVE/query').flush([]);
    await again;
    expect(service.problems()).toEqual([]);
  });

  it('retrieves a study, files it and gives back the platform\'s identifier', async () => {
    await searched();
    const coming = service.retrieve(service.rows()[0]);
    expect(await service.retrieve(service.rows()[0])).withContext('already on its way').toBeNull();
    http.expectOne('/api/v1/dicom-nodes/ARCHIVE/retrieve').flush({ jobId: 'j1', state: 'Success', progress: 100, error: null });
    await tick();
    http.expectOne('/api/v1/dicom-nodes/received').flush({ studyId: 'ours' });

    expect(await coming).toBe('ours');
    expect(service.rows()[0].id).toBe('ours');
    expect(service.rows()[0].remote!.studyId).toBe('ours');
    service.patch('ours', { status: 'REPORTED', priority: 'STAT' });
    expect(service.rows()[0].status).toBe('REPORTED');
    expect(service.retrieving().size).toBe(0);
    expect(await service.retrieve(service.rows()[0])).toBe('ours'); // nothing more to fetch
  });

  it('reports a retrieval the other server could not do, and lets it be tried again', async () => {
    await searched();
    const coming = service.retrieve(service.rows()[0]);
    http.expectOne('/api/v1/dicom-nodes/ARCHIVE/retrieve')
      .flush({ jobId: 'j1', state: 'Failure', progress: 0, error: 'Unknown destination' });

    await expectAsync(coming).toBeRejectedWith(jasmine.any(RetrieveFailed));
    expect(service.retrieving().size).toBe(0);
  });

  it('tells a fetch the platform read itself from one the other server had to send', async () => {
    await searched();
    const coming = service.retrieve(service.rows()[0]);
    http.expectOne('/api/v1/dicom-nodes/ARCHIVE/retrieve')
      .flush({ jobId: 'stream-1', state: 'Failure', progress: 0, error: 'Nothing was kept', streamed: true });

    await expectAsync(coming).toBeRejectedWith(jasmine.objectContaining({ message: 'Nothing was kept', streamed: true }));
  });
});
