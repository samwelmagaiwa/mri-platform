import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot } from '@angular/router';
import { Dialog } from '@angular/cdk/dialog';
import { metaData } from '@cornerstonejs/core';
import { annotation } from '@cornerstonejs/tools';
import { StudyService } from '@mri/core/services/study.service';
import { leaveViewerGuard } from '../app.routes';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { I18nService } from '../core/i18n/i18n.service';
import { PrefsService } from '../core/prefs.service';
import { UpdateService } from '../core/update.service';
import { MessageService } from '../ui/messages.service';
import { ExamLoader } from './exam-loader.service';
import { ReadingSession } from './reading-session.service';
import { ReadingStore } from './reading-store.service';
import { ViewerCommands } from './viewer-commands';
import { ViewerComponent } from './viewer.component';
import { ViewerEngine } from './viewer-engine';

const I18N = { provide: I18nService, useValue: { t: (k: string) => k } };

/** A reading session over one exam, with whatever `drawn` holds on its only image. */
function session(answers: boolean[]) {
  const drawn: unknown[] = [];
  const annotationRevision = signal(0);
  const asked: string[] = [];
  const exam = { key: 'e1', local: false, studyId: '1', series: [{ images: [{ imageId: 'i1' }] }] };
  TestBed.configureTestingModule({
    providers: [
      ReadingSession,
      I18N,
      { provide: ViewerEngine, useValue: {
        annotationRevision, keyImageVersion: signal(0), exams: signal([exam]),
        annotationsOf: () => drawn, keyImageUids: () => [],
      } },
      { provide: ReadingStore, useValue: {} },
      { provide: PpAuthService, useValue: { hasRole: () => true, user: () => ({ username: 'u' }) } },
      { provide: MessageService, useValue: { confirm: async (text: string) => { asked.push(text); return answers.shift() ?? false; } } },
    ],
  });
  const draw = (x: number) => {
    drawn.push({ metadata: { toolName: 'Length', referencedImageId: 'i1' }, data: { handles: { points: [[x, 0, 0], [x, 9, 0]] } } });
    annotationRevision.update((v) => v + 1);
  };
  return { reading: TestBed.inject(ReadingSession), asked, draw };
}

describe('ReadingSession leaving with unsaved work', () => {
  it('asks nothing when nothing was drawn', async () => {
    const { reading, asked } = session([]);
    expect(await reading.confirmClose()).toBeTrue();
    expect(asked).toEqual([]);
  });

  it('stays when both saving and discarding are refused, and keeps asking', async () => {
    const { reading, asked, draw } = session([false, false]);
    draw(1);
    expect(await reading.confirmClose()).toBeFalse();
    expect(reading.atRisk()).toBeTrue();
    expect(asked).toEqual(['rd.confirmSave', 'rd.closeNoSaveQ']);
  });

  it('does not ask twice on the way out once the user agreed to discard', async () => {
    const { reading, asked, draw } = session([false, true]);
    draw(1);
    expect(await reading.confirmClose()).toBeTrue();
    expect(await reading.confirmClose()).toBeTrue();
    expect(asked.length).toBe(2);
    expect(reading.atRisk()).toBeFalse();
  });

  it('asks again about work drawn after that agreement', async () => {
    const { reading, draw } = session([false, true]);
    draw(1);
    await reading.confirmClose();
    draw(2);
    expect(reading.atRisk()).toBeTrue();
  });
});

/** The commands over stubs that note, in order, what opening and leaving an exam did. */
function commands(opts: { mayLeave?: boolean; loadFails?: boolean; confirm?: boolean; selected?: number; hidden?: boolean; desktop?: boolean } = {}) {
  const log: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      ViewerCommands,
      I18N,
      { provide: ViewerEngine, useValue: {
        exams: signal([{ studyId: '1' }]),
        clearAnnotations: () => log.push('clear'),
        setExams: () => log.push('set'),
        record: () => undefined,
        deleteSelectedAnnotations: () => { log.push('delete-selected'); return opts.selected ?? 0; },
        hideCurrentImage: () => log.push('hide'),
        selectTool: (id: string) => log.push(`tool ${id}`),
        activeCanvas: () => ({ toDataURL: () => 'data:image/png;base64,' }),
      } },
      { provide: ReadingSession, useValue: {
        restore: async () => { log.push('restore'); },
        confirmClose: async () => { log.push('ask'); return opts.mayLeave ?? true; },
      } },
      { provide: ExamLoader, useValue: { loadStudy: async () => {
        if (opts.loadFails) throw new Error('offline');
        log.push('load');
        return { series: [] };
      } } },
      { provide: PpAuthService, useValue: { hasRole: () => true, logout: () => log.push('logout') } },
      { provide: MessageService, useValue: { confirm: async () => opts.confirm ?? true, alert: async (key: string) => { log.push(`alert ${key}`); } } },
      { provide: PrefsService, useValue: {
        prefs: () => ({ overlay: { annotations: !opts.hidden } }),
        patch: (p: { overlay: { annotations: boolean } }) => log.push(`annotations ${p.overlay.annotations}`),
      } },
      { provide: DesktopBridge, useValue: { isDesktop: !!opts.desktop, clipboardWriteImage: async () => { throw new Error('refused'); } } },
      { provide: UpdateService, useValue: {} },
      { provide: StudyService, useValue: {} },
      { provide: Router, useValue: {} },
      { provide: Dialog, useValue: {} },
    ],
  });
  const cmd = TestBed.inject(ViewerCommands);
  spyOn(cmd as unknown as { arrange(): void }, 'arrange'); // laying out the viewports is not under test
  return { cmd, log };
}

describe('ViewerCommands opening an exam', () => {
  it('empties the annotation store before restoring, so stored annotations are never doubled', async () => {
    const { cmd, log } = commands();
    await cmd.openStudies(['1']);
    expect(log).toEqual(['load', 'clear', 'set', 'restore']);
  });

  it('keeps what is on screen when the exam cannot be loaded', async () => {
    const { cmd, log } = commands({ loadFails: true });
    await cmd.openStudies(['1']);
    expect(log).toEqual([]);
  });

  it('offers to save before a refresh, and reloads nothing when the user cancels', async () => {
    const { cmd, log } = commands({ mayLeave: false });
    await cmd.exec('refresh');
    expect(log).toEqual(['ask']);
  });

  it('offers to save before logging off, and stays signed in when the user cancels', async () => {
    const { cmd, log } = commands({ mayLeave: false });
    await cmd.exec('file.logoff');
    expect(log).toEqual(['ask']);
  });

  it('logs off once the work is saved or discarded', async () => {
    const { cmd, log } = commands();
    await cmd.exec('file.logoff');
    expect(log).toEqual(['ask', 'logout']);
  });
});

describe('ViewerCommands Del key', () => {
  it('removes the selected measurement and leaves the image in place', async () => {
    const { cmd, log } = commands({ selected: 1 });
    await cmd.exec('edit.delete-annotations');
    expect(log).toEqual(['delete-selected']);
  });

  it('hides the image, and keeps every measurement, when none is selected', async () => {
    const { cmd, log } = commands({ selected: 0 });
    await cmd.exec('edit.delete-annotations');
    expect(log).toEqual(['delete-selected', 'hide']); // never 'clear'
  });
});

describe('ViewerCommands choosing a tool while measurements are hidden', () => {
  it('shows them again before a drawing tool is selected', async () => {
    const { cmd, log } = commands({ hidden: true });
    await cmd.exec('tool', 'measure');
    expect(log).toEqual(['annotations true', 'tool measure']);
  });

  it('leaves them hidden for a tool that draws nothing', async () => {
    const { cmd, log } = commands({ hidden: true });
    await cmd.exec('tool', 'zoom');
    expect(log).toEqual(['tool zoom']);
  });
});

describe('ViewerCommands copying an image that cannot be copied', () => {
  it('says why on a browser page that is not encrypted, and what to use instead', async () => {
    spyOnProperty(window, 'isSecureContext').and.returnValue(false);
    const { cmd, log } = commands();
    await cmd.exec('edit.copy');
    expect(log).toEqual(['alert vc.copyNeedsSecure']);
  });

  it('does not blame the connection in the desktop application', async () => {
    spyOnProperty(window, 'isSecureContext').and.returnValue(false);
    const { cmd, log } = commands({ desktop: true });
    await cmd.exec('edit.copy');
    expect(log).toEqual(['alert vc.copyFail']);
  });
});

describe('leaving the viewer route', () => {
  const leave = (url: string, mayLeave: boolean) => leaveViewerGuard(
    { mayLeave: async () => mayLeave } as unknown as ViewerComponent,
    {} as ActivatedRouteSnapshot, {} as RouterStateSnapshot, { url } as RouterStateSnapshot,
  );

  it('follows the user\'s answer on the way to the worklist', async () => {
    expect(await leave('/worklist', false)).toBeFalse();
    expect(await leave('/worklist', true)).toBeTrue();
  });

  it('never holds back a forced sign-out behind a question', () => {
    expect(leave('/login?reason=idle', false)).toBeTrue();
    expect(leave('/change-password', false)).toBeTrue();
  });
});

function realEngine(): ViewerEngine {
  TestBed.configureTestingModule({
    providers: [
      ViewerEngine,
      I18N,
      { provide: PrefsService, useValue: { prefs: () => ({}) } },
      { provide: PpAuthService, useValue: {} },
    ],
  });
  return TestBed.inject(ViewerEngine);
}

const draw = (uid: string) => annotation.state.addAnnotation(
  { annotationUID: uid, metadata: { toolName: 'Length', FrameOfReferenceUID: 'f' }, data: {} } as never, 'f' as never);

describe('ViewerEngine deleting measurements', () => {
  afterEach(() => { annotation.selection.deselectAnnotation(); annotation.state.removeAllAnnotations(); });

  it('deletes only the selected one, and does not count it as selected afterwards', () => {
    const engine = realEngine();
    draw('a'); draw('b');
    annotation.selection.setAnnotationSelected('a', true);
    expect(engine.deleteSelectedAnnotations()).toBe(1);
    expect(annotation.state.getAllAnnotations().map((x) => x.annotationUID)).toEqual(['b']);
    expect(engine.deleteSelectedAnnotations()).toBe(0); // so the next Del hides the image instead of doing nothing
  });
});

describe('ViewerEngine following the ROI / Annotation setting', () => {
  it('puts a drawing tool down when measurements are hidden, so none stays on screen', () => {
    const prefs = signal({ overlay: { annotations: true } });
    TestBed.configureTestingModule({
      providers: [ViewerEngine, I18N, { provide: PrefsService, useValue: { prefs } }, { provide: PpAuthService, useValue: {} }],
    });
    const engine = TestBed.inject(ViewerEngine);
    engine.selectTool('measure');
    TestBed.tick();
    expect(engine.tool()).toBe('measure');
    prefs.set({ overlay: { annotations: false } });
    TestBed.tick();
    expect(engine.annotationsVisible()).toBeFalse();
    expect(engine.tool()).toBe('arrow');
  });
});

describe('ViewerEngine life size', () => {
  const planes: Record<string, unknown> = {
    'calibrated': { pixelSpacing: [0.5, 0.5], rowPixelSpacing: 0.5, columnPixelSpacing: 0.5 },
    'no-spacing': { pixelSpacing: undefined, rowPixelSpacing: 1, columnPixelSpacing: 1 },
  };
  const provider = (type: string, query: unknown) => {
    const id = String(query);
    if (type === 'imagePlaneModule') return planes[id];
    return type === 'calibratedPixelSpacing' && id === 'calibrated' ? { rowPixelSpacing: 1, columnPixelSpacing: 1 } : undefined;
  };
  beforeAll(() => metaData.addProvider(provider, 10000));
  afterAll(() => metaData.removeProvider(provider));

  /** Applies Real Size to a 400 px high viewport showing `imageId`, and returns what the camera was told. */
  function applyTo(imageId: string): jasmine.Spy {
    TestBed.configureTestingModule({
      providers: [ViewerEngine, I18N, { provide: PrefsService, useValue: { prefs: () => ({ realSizePitchMm: 0.25 }) } }, { provide: PpAuthService, useValue: {} }],
    });
    const engine = TestBed.inject(ViewerEngine) as unknown as { applyRealSize(vp: unknown): void };
    const setCamera = jasmine.createSpy('setCamera');
    engine.applyRealSize({
      element: { clientHeight: 400 }, getCurrentImageId: () => imageId, canvasToWorld: (p: number[]) => [p[0], p[1], 0],
      getCamera: () => ({ focalPoint: [0, 0, 0] }), setCamera,
    });
    return setCamera;
  }

  it('allows for a calibration: twice as large in reality means half as much of the file on the same screen', () => {
    // 400 px x 0.25 mm = 100 mm of glass; at 2 real mm per file mm that holds 50 file mm, so the half height is 25.
    expect(applyTo('calibrated').calls.mostRecent().args[0].parallelScale).toBeCloseTo(25, 6);
  });

  it('leaves an image of unknown pixel size as it is', () => {
    expect(applyTo('no-spacing')).not.toHaveBeenCalled();
  });
});

describe('ViewerEngine closing', () => {
  it('leaves no annotation behind for the next exam or the next user', () => {
    const engine = realEngine();
    draw('left-over');
    expect(annotation.state.getAllAnnotations().length).toBe(1);
    engine.destroy();
    expect(annotation.state.getAllAnnotations().length).toBe(0);
  });
});
