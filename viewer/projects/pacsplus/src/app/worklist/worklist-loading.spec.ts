import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of } from 'rxjs';
import type { HisWorklistItem, HisWorklistPage, StudyDetail } from '@mri/core/models/study.model';
import { DepartmentService, ReportTemplateService, StudyService } from '@mri/core/services/study.service';
import { ReportService } from '@mri/core/services/report.service';
import { ReportLockSession } from '@mri/core/services/report-lock.session';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { DicomWebService } from '../core/dicomweb.service';
import { I18nService } from '../core/i18n/i18n.service';
import { PrefsService } from '../core/prefs.service';
import { UnsavedWork } from '../core/unsaved-work.service';
import { UpdateService } from '../core/update.service';
import { DicomServersApi } from '../dicom-servers/dicom-servers.api';
import { ExamCommands } from './exam-commands.service';
import { RemoteExams } from './remote-exams.service';
import { ReportAuthoring } from './report-authoring.service';
import { WorklistApi } from './worklist-api.service';
import { WorklistComponent } from './worklist.component';

/** What the list shows while it is being fetched, and what a reload may not take away. The screen itself is not rendered. */

const exam = (id: string) => ({
  id, patientId: '', patientName: 'SYNTHETIC^PATIENT', modality: 'MR', description: '', status: 'RECEIVED',
  receivedAt: '2026-12-30T08:00:00Z', priority: 'ROUTINE', seriesCount: 1, imageCount: 1,
}) as unknown as StudyDetail;

const order = (orderNumber: string) => ({ orderNumber, medicalRecordNumber: 'SYN-1', patientName: 'SYNTHETIC PATIENT', modality: 'CT' }) as unknown as HisWorklistItem;

function setup() {
  const queries: Subject<{ content: StudyDetail[]; totalElements: number }>[] = [];
  const studies = new Map<string, Subject<StudyDetail>>();
  const ranges: { from: string; to: string }[] = [];
  let answerRange: (call: number) => HisWorklistPage = () => ({ content: [], hisAvailable: true, failedDays: [] }) as unknown as HisWorklistPage;

  const searching = signal<{ done: number; total: number } | null>(null);
  const retrieving = signal<ReadonlyMap<string, number>>(new Map());
  // Nobody else has the report unless a test says so.
  const lock = {
    holder: signal(''), freed: new Subject<string>(), watch: () => {}, changed: () => {},
    claim: async () => true, release: () => {}, refresh: async () => {},
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: WorklistApi, useValue: { query: () => { const s = new Subject<{ content: StudyDetail[]; totalElements: number }>(); queries.push(s); return s; } } },
      {
        provide: StudyService,
        useValue: {
          getStudy: (id: string) => { const s = new Subject<StudyDetail>(); studies.set(id, s); return s; },
          getHisWorklist: () => of({ content: [], hisAvailable: true }),
          getHisWorklistRange: (from: string, to: string): Observable<HisWorklistPage> => { ranges.push({ from, to }); return of(answerRange(ranges.length)); },
        },
      },
      { provide: ReportService, useValue: { getReport: () => of(null) } },
      { provide: ReportTemplateService, useValue: { list: () => of([]) } },
      { provide: DepartmentService, useValue: { list: () => of([]) } },
      { provide: ReportAuthoring, useValue: { phrases: signal([]), phrasesFailed: signal(false), loadPhrases: async () => {} } },
      { provide: ExamCommands, useValue: {} },
      { provide: DicomServersApi, useValue: {} },
      { provide: DicomWebService, useValue: {} },
      { provide: UpdateService, useValue: {} },
      { provide: DesktopBridge, useValue: { info: () => null } },
      { provide: PpAuthService, useValue: { hasRole: () => true, user: () => ({ username: 'loading-spec' }), isLoggedIn: () => true } },
      { provide: PrefsService, useValue: { prefs: signal({}), patch: () => {} } },
    ],
  });
  TestBed.overrideComponent(WorklistComponent, {
    set: {
      template: '', templateUrl: undefined, styles: [], styleUrl: undefined, imports: [],
      providers: [
        { provide: RemoteExams, useValue: { rows: signal([]), servers: signal([]), problems: signal([]), retrieving, searching, search: async () => {}, patch: () => {} } },
        { provide: ReportLockSession, useValue: lock },
      ],
    },
  });
  const fixture = TestBed.createComponent(WorklistComponent);
  fixture.detectChanges();
  const list = fixture.componentInstance;
  const t = (key: Parameters<I18nService['t']>[0]) => TestBed.inject(I18nService).t(key);
  const answer = async (rows: StudyDetail[]) => {
    const q = queries[queries.length - 1];
    q.next({ content: rows, totalElements: rows.length });
    q.complete();
    await settle();
  };
  return { list, t, answer, lock, searching, retrieving, studies, ranges, answerRange: (f: typeof answerRange) => { answerRange = f; } };
}

const settle = () => new Promise<void>((r) => setTimeout(r));

describe('Worklist: while a list is being fetched', () => {
  afterEach(() => localStorage.removeItem('pp.recent.loading-spec'));

  it('shows the loader after sign-in until there are rows', async () => {
    const s = setup();
    expect(s.list.firstLoad()).toBeTrue();
    expect(s.list.listLoader()).toEqual({ message: s.t('wl.loadingImages'), percent: null });
    await s.answer([exam('1')]);
    expect(s.list.listLoader()).toBeNull();
    expect(s.list.firstLoad()).toBeFalse();
  });

  it('keeps it while the image servers are still being searched and nothing is listed', async () => {
    const s = setup();
    s.searching.set({ done: 0, total: 2 });
    await s.answer([]);
    expect(s.list.listLoader()?.message).toContain('2');
    s.searching.set(null);
    expect(s.list.listLoader()).toBeNull();
  });

  it('does not leave the Images rows under Local, and lists local studies as they arrive', async () => {
    localStorage.setItem('pp.recent.loading-spec', JSON.stringify(['slow', 'quick']));
    const s = setup();
    await s.answer([exam('images-only')]);
    s.list.setSource('local');
    expect(s.list.rows().length).toBe(0);
    expect(s.list.listLoader()?.message).toBe(s.t('wl.loadingLocal'));
    s.studies.get('quick')!.next(exam('quick'));
    s.studies.get('quick')!.complete();
    await settle();
    expect(s.list.rows().map((r) => r.id)).withContext('before the slow one has answered').toEqual(['quick']);
    expect(s.list.listLoader()).toBeNull();
    s.studies.get('slow')!.next(exam('slow'));
    s.studies.get('slow')!.complete();
    await settle();
    expect(s.list.rows().length).toBe(2);
  });

  it('marks the row of a study being retrieved and shows one banner for all of them', async () => {
    const s = setup();
    await s.answer([{ ...exam('1'), studyInstanceUid: '1.2.3' }, { ...exam('2'), studyInstanceUid: '1.2.4' }]);
    expect(s.list.fetchBanner()).toBeNull();
    s.retrieving.set(new Map([['1.2.3', 0]]));
    expect(s.list.fetching(s.list.rows()[0])).withContext('nothing has arrived yet, but it is on its way').toBe(0);
    expect(s.list.fetching(s.list.rows()[1])).toBeNull();
    s.retrieving.set(new Map([['1.2.3', 45], ['9.9.9', 10]]));
    expect(s.list.fetchBanner()?.percent).toBe(27);
    expect(s.list.fetchBanner()?.message).toContain('2');
  });

  const askForTwoMonths = async (s: ReturnType<typeof setup>) => {
    await s.answer([]);
    s.list.filters.update((f) => ({ ...f, from: '2026-11-01', to: '2026-12-30' }));
    s.list.setSource('orders');
    await settle();
  };

  it('asks for the newest week first, and does not give up because that week is silent', async () => {
    const s = setup();
    s.answerRange((call) => (call === 1
      ? { content: [], hisAvailable: false, failedDays: ['2026-12-30'] }
      : { content: [order(`O-${call}`)], hisAvailable: true, failedDays: [] }) as unknown as HisWorklistPage);
    await askForTwoMonths(s);
    expect(s.ranges[0]).toEqual({ from: '2026-12-23', to: '2026-12-30' });
    expect(s.ranges.length).toBe(3);
    expect(s.list.orders().length).toBe(2);
    expect(s.list.error()).toContain('2026-12-30');
  });

  it('stops after the next stretch when the HIS answers for none of it', async () => {
    const s = setup();
    s.answerRange(() => ({ content: [], hisAvailable: false, failedDays: ['2026-12-30'] }) as unknown as HisWorklistPage);
    await askForTwoMonths(s);
    expect(s.ranges.length).toBe(2);
    expect(s.list.error()).toBe(s.t('wl.errHis'));
    expect(s.list.listLoader()).toBeNull();
  });

  it('keeps the exam and its text when an unsaved report would be dropped by a reload', async () => {
    const s = setup();
    await s.answer([exam('1')]);
    s.list.select(s.list.rows()[0], 0);
    s.list.reportText.set('half a sentence');
    s.list.reportDirty.set(true);
    const again = s.list.reload();
    await s.answer([]);
    await again;
    expect(s.list.focused()?.id).toBe('1');
    expect(s.list.reportText()).toBe('half a sentence');

    s.list.reportDirty.set(false);
    const after = s.list.reload();
    await s.answer([]);
    await after;
    expect(s.list.focused()).toBeNull();
    expect(s.list.reportText()).toBe('');
  });

  it('still counts typed text as unsaved once somebody else has taken the report', async () => {
    const s = setup();
    await s.answer([exam('1')]);
    s.list.select(s.list.rows()[0], 0);
    s.list.reportText.set('half a sentence');
    s.list.reportDirty.set(true);
    s.lock.holder.set('another.reader');
    TestBed.tick();
    expect(s.list.canEditReport()).toBeFalse();
    expect(TestBed.inject(UnsavedWork).report()).withContext('no restart for an update').toBeTrue();
    const closing = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    s.list.onBeforeUnload(closing);
    expect(closing.defaultPrevented).withContext('closing the window asks first').toBeTrue();
  });
});
