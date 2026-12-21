import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import type { AnalysisJob, SuggestedRegion } from '@mri/core/models/analysis.model';
import { AnalysisService } from '@mri/core/services/analysis.service';
import { ReportPhraseService } from '@mri/core/services/study.service';
import { buildAiFindingsText } from '@mri/features/report-editor/ai-report-draft';
import { ReadingStore } from '../viewer/reading-store.service';
import { ExamRow } from './exam.model';
import { ReportAuthoring } from './report-authoring.service';

const exam = { id: 'study-1', studyInstanceUid: '1.2.3' } as ExamRow;
const job = (status: string) => ({ id: 'job-1', status } as AnalysisJob);
const nodule: SuggestedRegion = {
  id: 'r1', analysisJobId: 'job-1', label: 'nodule', confidence: 0.91, boundingBox: null, reviewStatus: 'ACCEPTED',
  reviewedBy: null, reviewedAt: null, editedGeometry: null,
  geometry: JSON.stringify({ finding: 'lung_nodule', lesion_index: 1, side: 'right', vertical_zone: 'upper', mean_axial_diameter_mm: 8.4, volume_ml: 0.31, size_mm: { rl: 8, ap: 9, si: 8 } }),
};

describe('AI findings text', () => {
  it('lists only usable findings, marking the unreviewed ones', () => {
    const pending: SuggestedRegion = { ...nodule, id: 'r2', reviewStatus: 'PENDING' };
    const rejected: SuggestedRegion = { ...nodule, id: 'r3', reviewStatus: 'REJECTED' };
    const text = buildAiFindingsText([nodule, pending, rejected]);
    expect(text.startsWith('AI FINDINGS (advisory')).toBeTrue();
    expect(text).toContain('Lungs:');
    expect(text.match(/Nodule 1/g)?.length).toBe(2); // the rejected one is left out
    expect(text).toContain('(not yet reviewed)');
  });

  it('says so when the AI found nothing', () => {
    expect(buildAiFindingsText([])).toContain('The AI did not detect a suspicious finding');
  });
});

describe('ReportAuthoring', () => {
  let analysis: jasmine.SpyObj<AnalysisService>;
  let store: jasmine.SpyObj<ReadingStore>;
  let phrases: jasmine.SpyObj<ReportPhraseService>;
  let svc: ReportAuthoring;

  beforeEach(() => {
    analysis = jasmine.createSpyObj('AnalysisService', ['getLatestJob', 'getRegions']);
    store = jasmine.createSpyObj('ReadingStore', ['latest']);
    phrases = jasmine.createSpyObj('ReportPhraseService', ['list']);
    TestBed.configureTestingModule({ providers: [
      { provide: AnalysisService, useValue: analysis }, { provide: ReadingStore, useValue: store }, { provide: ReportPhraseService, useValue: phrases },
    ] });
    svc = TestBed.inject(ReportAuthoring);
  });

  it('loads phrases and survives the endpoint being unavailable', async () => {
    phrases.list.and.returnValue(of([{ id: '1', shortcut: 'fu', text: 't', modality: null, region: null, updatedAt: '' }]));
    await svc.loadPhrases();
    expect(svc.phrases().length).toBe(1);
    phrases.list.and.returnValue(throwError(() => new Error('403')));
    await svc.loadPhrases();
    expect(svc.phrases()).toEqual([]);
  });

  it('returns the AI findings of a completed analysis', async () => {
    analysis.getLatestJob.and.returnValue(of(job('DONE')));
    analysis.getRegions.and.returnValue(of([nodule]));
    const r = await svc.aiFindings(exam);
    expect(r.gap).toBeUndefined();
    expect(r.text).toContain('Nodule 1');
    expect(analysis.getRegions).toHaveBeenCalledWith('study-1', 'job-1');
  });

  it('reports why there is no AI text: not finished, or a failed request', async () => {
    analysis.getLatestJob.and.returnValue(of(job('PENDING')));
    expect(await svc.aiFindings(exam)).toEqual({ text: '', gap: 'no-ai' });
    analysis.getLatestJob.and.returnValue(throwError(() => new Error('down')));
    expect(await svc.aiFindings(exam)).toEqual({ text: '', gap: 'ai-failed' });
  });

  it('reports why there is no measurement text', async () => {
    store.latest.and.resolveTo(null);
    expect(await svc.measurements(exam, 'dr.who')).toEqual({ text: '', gap: 'no-measurements' });
    expect(store.latest).toHaveBeenCalledWith('1.2.3', 'sr', 'dr.who');
    store.latest.and.rejectWith(new Error('network'));
    expect(await svc.measurements(exam, 'dr.who')).toEqual({ text: '', gap: 'measurements-failed' });
    store.latest.calls.reset();
    expect(await svc.measurements({ ...exam, studyInstanceUid: null } as ExamRow, 'dr.who')).toEqual({ text: '', gap: 'no-measurements' });
    expect(store.latest).not.toHaveBeenCalled();
  });

  it('treats a stored document that is not this exam\'s as unreadable, not as text', async () => {
    store.latest.and.resolveTo({ doc: { seriesUid: 's', sopUid: 'o', version: 1 }, bytes: new Uint8Array([1, 2, 3]) });
    expect((await svc.measurements(exam, 'dr.who')).gap).toBe('measurements-failed');
  });
});
