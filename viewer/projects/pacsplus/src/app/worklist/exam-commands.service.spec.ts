import { TestBed } from '@angular/core/testing';
import { Dialog } from '@angular/cdk/dialog';
import { of, throwError } from 'rxjs';
import type { StudySummary } from '@mri/core/models/study.model';
import { StudyService } from '@mri/core/services/study.service';
import { ReportService } from '@mri/core/services/report.service';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { MessageService } from '../ui/messages.service';
import { ExamCommands, ExamMenuContext } from './exam-commands.service';

const exam = { id: 'study-1', patientName: 'DOE^JANE', description: 'CT CHEST' } as unknown as StudySummary;

describe('ExamCommands.softDelete', () => {
  let confirm: jasmine.Spy;
  let alert: jasmine.Spy;
  let softDelete: jasmine.Spy;
  let ctx: jasmine.SpyObj<Pick<ExamMenuContext, 'reload' | 'forget'>>;
  let commands: ExamCommands;

  beforeEach(() => {
    confirm = jasmine.createSpy('confirm').and.resolveTo(true);
    alert = jasmine.createSpy('alert').and.resolveTo(undefined);
    softDelete = jasmine.createSpy('softDelete').and.returnValue(of({}));
    ctx = jasmine.createSpyObj('ctx', ['reload', 'forget']);
    TestBed.configureTestingModule({
      providers: [
        { provide: StudyService, useValue: { softDelete } },
        { provide: ReportService, useValue: {} },
        { provide: DesktopBridge, useValue: {} },
        { provide: PpAuthService, useValue: { hasRole: () => true } },
        { provide: MessageService, useValue: { confirm, alert } },
        { provide: Dialog, useValue: {} },
      ],
    });
    commands = TestBed.inject(ExamCommands);
  });

  const run = () => commands.softDelete(exam, ctx as unknown as ExamMenuContext);

  it('deletes the exam, forgets it from the recent list and reloads', async () => {
    await run();
    expect(softDelete).toHaveBeenCalledOnceWith('study-1');
    expect(ctx.forget).toHaveBeenCalledOnceWith(['study-1']);
    expect(ctx.reload).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the user cancels', async () => {
    confirm.and.resolveTo(false);
    await run();
    expect(softDelete).not.toHaveBeenCalled();
    expect(ctx.forget).not.toHaveBeenCalled();
    expect(ctx.reload).not.toHaveBeenCalled();
  });

  it('tells the user and keeps the exam in the list when the server refuses', async () => {
    softDelete.and.returnValue(throwError(() => new Error('403')));
    await run();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(ctx.forget).not.toHaveBeenCalled();
    expect(ctx.reload).not.toHaveBeenCalled();
  });
});

describe('ExamCommands.menuFor by role', () => {
  /** The entries a role can actually run; the server accepts exactly these from it. */
  function enabled(role: string): string[] {
    TestBed.configureTestingModule({
      providers: [
        { provide: StudyService, useValue: {} },
        { provide: ReportService, useValue: {} },
        { provide: DesktopBridge, useValue: {} },
        { provide: PpAuthService, useValue: { hasRole: (...roles: string[]) => roles.includes(role) } },
        { provide: MessageService, useValue: {} },
        { provide: Dialog, useValue: {} },
      ],
    });
    const ctx = { selection: [], templates: () => [] } as unknown as ExamMenuContext;
    return TestBed.inject(ExamCommands).menuFor(exam, ctx)
      .filter((item) => item.id && !item.disabled)
      .map((item) => item.id as string);
  }

  const REPORTING = ['direct-reading', 'confirmed'];
  const TRIAGE = ['urgent', 'routine', 'folder', 'scp', 'refer'];
  const CORRECTING = ['modify', 'matching', 'merge-patient', 'merge', 'split'];

  it('gives the Radiology HOD everything a radiologist has, and no corrections or deletion', () => {
    const ids = enabled('RADIOLOGY_HOD');
    expect(ids).toEqual(jasmine.arrayContaining([...REPORTING, ...TRIAGE, 'open']));
    for (const id of [...CORRECTING, 'delete']) {
      expect(ids).not.toContain(id);
    }
  });

  it('keeps reporting from technicians and gives them corrections', () => {
    const ids = enabled('TECHNICIAN');
    expect(ids).toEqual(jasmine.arrayContaining([...TRIAGE, ...CORRECTING]));
    for (const id of REPORTING) {
      expect(ids).not.toContain(id);
    }
  });

  it('lets a referring doctor open and read, and change nothing', () => {
    const ids = enabled('CLINICIAN');
    expect(ids).toContain('open');
    for (const id of [...REPORTING, ...TRIAGE, ...CORRECTING, 'delete']) {
      expect(ids).not.toContain(id);
    }
  });
});
