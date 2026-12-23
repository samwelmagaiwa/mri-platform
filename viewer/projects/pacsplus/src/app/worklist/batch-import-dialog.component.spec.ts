import { TestBed } from '@angular/core/testing';
import { DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { DicomUploadService } from '../core/dicom-upload.service';
import { PrefsService } from '../core/prefs.service';
import { MessageService } from '../ui/messages.service';
import type { UploadPart, UploadResult } from '../core/batch-import';
import { BatchImportDialogComponent } from './batch-import-dialog.component';

const dicom = (): ArrayBuffer => {
  const b = new Uint8Array(200);
  b.set([0x44, 0x49, 0x43, 0x4d], 128);
  return b.buffer;
};

const FILES = [
  { relPath: 'IM1', size: 200 }, { relPath: 'IM2', size: 200 }, { relPath: 'sub/IM3', size: 200 },
  { relPath: 'readme.txt', size: 20 }, { relPath: 'DICOMDIR', size: 900 },
];

describe('BatchImportDialogComponent', () => {
  let closed: unknown[];
  let alerts: string[];
  let uploads: UploadPart[][];
  let saved: Record<string, unknown>[];
  let answer: (parts: UploadPart[]) => Promise<UploadResult>;

  function create(opts: { desktop?: boolean; importRecursive?: boolean } = {}) {
    TestBed.resetTestingModule(); // a test may build the dialog more than once
    localStorage.setItem('pp.lang', 'en'); // these specs read English labels and messages
    closed = []; alerts = []; uploads = []; saved = [];
    answer = async (parts) => ({ uploaded: parts.length, duplicates: 0, invalid: 0, errors: [] });
    const bridge = {
      isDesktop: opts.desktop ?? true,
      pickFolder: async () => ({ handleId: 'h1', name: 'Exports' }),
      listFolder: async () => ({ files: FILES, truncated: false }),
      readFileHead: async () => dicom(),
      readFile: async () => dicom(),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: DialogRef, useValue: { close: (v: unknown) => closed.push(v) } },
        { provide: DesktopBridge, useValue: bridge },
        { provide: DicomUploadService, useValue: { upload: (parts: UploadPart[]) => { uploads.push(parts); return answer(parts); } } },
        { provide: PrefsService, useValue: { prefs: signal({ importRecursive: opts.importRecursive }), patch: (p: Record<string, unknown>) => saved.push(p) } },
        { provide: MessageService, useValue: { alert: async (t: string) => { alerts.push(t); } } },
      ],
    });
    const fixture = TestBed.createComponent(BatchImportDialogComponent);
    fixture.detectChanges();
    return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  const button = (el: HTMLElement, label: RegExp): HTMLButtonElement =>
    Array.from(el.querySelectorAll('button')).find((b) => label.test(b.textContent ?? '')) as HTMLButtonElement;

  it('starts empty, with Start and Stop unavailable', () => {
    const { el, cmp } = create();
    expect(cmp.rows()).toEqual([]);
    expect(button(el, /^Start$/).disabled).toBeTrue();
    expect(button(el, /^Stop$/).disabled).toBeTrue();
  });

  it('lists the files of a chosen folder, leaving out what is never an image', async () => {
    const { cmp, fixture, el } = create();
    await cmp.browse();
    fixture.detectChanges();

    expect(cmp.folderName()).toBe('Exports');
    expect(cmp.rows().map((r) => r.relPath)).toEqual(['IM1', 'IM2', 'sub/IM3']);
    expect(button(el, /^Start$/).disabled).toBeFalse();
  });

  it('follows the sub-folder option', async () => {
    const { cmp } = create();
    await cmp.browse();
    cmp.recursive = false;
    cmp.reselect();
    expect(cmp.rows().map((r) => r.relPath)).toEqual(['IM1', 'IM2']);
  });

  it('starts with the saved sub-folder choice, and with sub-folders on when nothing was saved', () => {
    expect(create({ importRecursive: false }).cmp.recursive).toBeFalse();
    expect(create().cmp.recursive).toBeTrue();
  });

  it('sends the files, shows the result and tells the worklist how many arrived', async () => {
    const { cmp, fixture, el } = create();
    await cmp.browse();
    await cmp.start();
    fixture.detectChanges();

    expect(cmp.rows().map((r) => r.status)).toEqual(['imported', 'imported', 'imported']);
    expect(uploads.map((u) => u.map((p) => p.name))).toEqual([['f0.dcm', 'f1.dcm', 'f2.dcm']]);
    expect(el.querySelector('.total')?.textContent).toContain('3');
    expect(cmp.running()).toBeFalse();
    expect(cmp.message()).toContain('3 imported');

    cmp.close();
    expect(closed).toEqual([3]);
  });

  it('shows files the server rejected, and does not call that an error of the import itself', async () => {
    const { cmp } = create();
    answer = async () => ({ uploaded: 2, duplicates: 0, invalid: 1, errors: ['f1.dcm: damaged'] });
    await cmp.browse();
    await cmp.start();

    expect(cmp.rows().map((r) => r.status)).toEqual(['imported', 'rejected', 'imported']);
    expect(cmp.rows()[1].detail).toBe('damaged');
    expect(cmp.problem()).toBeFalse();
  });

  it('says so when the server refuses the files, and stops trying', async () => {
    const { cmp } = create();
    answer = async () => { throw Object.assign(new Error('no'), { status: 403 }); };
    await cmp.browse();
    await cmp.start();

    expect(cmp.rows().every((r) => r.status === 'failed')).toBeTrue();
    expect(cmp.rows()[0].detail).toContain('HTTP 403');
    expect(cmp.message()).toContain('3 failed');
    expect(cmp.problem()).toBeTrue();
    expect(closed).toEqual([]);
  });

  it('saves the sub-folder choice only when asked to', async () => {
    const a = create();
    await a.cmp.browse();
    await a.cmp.start();
    expect(saved).toEqual([]);

    const b = create();
    b.cmp.saveOption = true;
    b.cmp.recursive = false;
    await b.cmp.browse();
    await b.cmp.start();
    expect(saved).toEqual([{ importRecursive: false }]);
  });

  it('cancels the request in flight on Stop and keeps the unsent files waiting', async () => {
    const { cmp } = create();
    answer = (parts) => new Promise<UploadResult>((_, reject) => {
      // A real request ends when the signal aborts; this fake ends when Stop is pressed.
      queueMicrotask(() => { cmp.stop(); reject(new Error('cancelled')); });
      void parts;
    });
    await cmp.browse();
    await cmp.start();

    expect(cmp.rows().map((r) => r.status)).toEqual(['queued', 'queued', 'queued']);
    expect(cmp.message()).toContain('Stopped');
    expect(cmp.queued()).toBeTrue(); // Start can pick up where it stopped
  });

  it('refuses to browse outside the desktop app', async () => {
    const { cmp } = create({ desktop: false });
    await cmp.browse();
    expect(alerts).toEqual(['Batch Import needs the desktop app.']);
    expect(cmp.folderName()).toBe('');
  });

  it('closing during an import stops it and reports what had arrived', async () => {
    const { cmp } = create();
    await cmp.browse();
    cmp.running.set(true);
    cmp.close();
    expect(closed).toEqual([0]);
  });
});
