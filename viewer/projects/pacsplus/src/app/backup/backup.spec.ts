import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { of, throwError } from 'rxjs';
import { I18nService } from '../core/i18n/i18n.service';
import { translateEn } from '../core/i18n/translate';
import { MenuService } from '../ui/menu.service';
import { BackupApi, BackupConfig, BackupView } from './backup.api';
import { isValid, scheduleText, sizeText, warnings } from './backup-text';
import { BackupTabComponent, FOLLOW_EVERY_MS } from './backup-tab.component';
import { BackupSettingsDialogComponent } from './backup-settings-dialog.component';

const monthly = (time: string) => ({ enabled: true, frequency: 'MONTHLY' as const, time, weekday: 7, monthDay: 1 });
const config = (): BackupConfig => ({ records: monthly('02:00'), images: monthly('03:00'), keepDays: 365, keepCount: 6 });

function view(over: Partial<BackupView> = {}, status: Partial<BackupView['status']> = {}): BackupView {
  return {
    config: config(), customised: false, updatedAt: null, updatedBy: null, agentOnline: true, pending: null,
    status: {
      agentSeenAt: '2026-12-29T10:00:00Z', encrypted: true, timeZone: 'Africa/Dar_es_Salaam', running: null,
      plans: { records: { nextRunAt: '2027-01-01T02:00:00Z', lastSuccessAt: null } }, runs: [], freeBytes: 2048,
      offsiteFetchedAt: '2026-12-29T01:00:00Z', ...status,
    },
    ...over,
  };
}

describe('backup wording', () => {
  it('describes each schedule', () => {
    expect(scheduleText(monthly('02:00'), translateEn, 'en')).toBe('Every month on day 1 at 02:00');
    expect(scheduleText({ ...monthly('23:30'), frequency: 'WEEKLY', weekday: 1 }, translateEn, 'en')).toBe('Every Monday at 23:30');
    expect(scheduleText({ ...monthly('01:00'), frequency: 'DAILY' }, translateEn, 'en')).toBe('Every day at 01:00');
    expect(scheduleText({ ...monthly('01:00'), enabled: false }, translateEn, 'en')).toBe('Automatic backup is off');
  });

  it('writes sizes a person can read', () => {
    expect(sizeText(512)).toBe('512 B');
    expect(sizeText(21_500_000)).toBe('20.5 MB');
    expect(sizeText(1_257_000_000)).toBe('1.2 GB');
    expect(sizeText(null)).toBe('');
  });

  it('warns about what endangers the data', () => {
    const found = warnings(view({}, {
      encrypted: false, offsiteFetchedAt: null,
      runs: [{ id: 'a', what: 'images', trigger: 'SCHEDULED', requestedBy: null, startedAt: null, finishedAt: null,
               status: 'FAILED', sizeBytes: null, message: 'Disk full' }],
    }), translateEn);

    expect(found.length).toBe(4);
    expect(found[0]).toContain('Disk full');
    expect(found[1]).toContain('up to a month');
    expect(found[2]).toContain('No other computer');
    expect(found[3]).toContain('not encrypted');
  });

  it('says only what it knows while the service is silent', () => {
    const found = warnings(view({ agentOnline: false }, { encrypted: false, offsiteFetchedAt: null }), translateEn);

    expect(found[0]).toContain('not running');
    expect(found.join()).not.toContain('not encrypted');
    expect(found.join()).not.toContain('No other computer');
  });

  it('refuses values the server would refuse', () => {
    expect(isValid(config())).toBeTrue();
    expect(isValid({ ...config(), keepDays: 1 })).toBeFalse();
    expect(isValid({ ...config(), keepCount: 2.5 })).toBeFalse();
    expect(isValid({ ...config(), records: { ...monthly('24:00') } })).toBeFalse();
    expect(isValid({ ...config(), images: { ...monthly('03:00'), monthDay: 31 } })).toBeFalse();
  });
});

describe('BackupTabComponent', () => {
  let api: jasmine.SpyObj<BackupApi>;
  let menu: jasmine.SpyObj<MenuService>;

  beforeEach(() => {
    localStorage.removeItem('pp.lang');
    api = jasmine.createSpyObj<BackupApi>('BackupApi', ['view', 'save', 'run']);
    menu = jasmine.createSpyObj<MenuService>('MenuService', ['open']);
    TestBed.configureTestingModule({ providers: [{ provide: BackupApi, useValue: api }, { provide: MenuService, useValue: menu }] });
  });

  function render() {
    const fixture = TestBed.createComponent(BackupTabComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    return { fixture, tab: fixture.componentInstance, text: () => el.textContent ?? '', el };
  }

  it('shows the monthly schedule and why the history is empty', () => {
    api.view.and.returnValue(of(view()));

    const { text } = render();

    expect(text()).toContain('Every month on day 1 at 02:00');
    expect(text()).toContain('No backup has run yet. The first is due');
  });

  it('says the service is not running instead of showing an empty table', () => {
    api.view.and.returnValue(of(view({ agentOnline: false }, { plans: {} })));

    const { text, el } = render();

    expect(text()).toContain('Not running');
    expect(text()).toContain('the backup service on the server has not reported');
    expect(el.querySelector('table')).toBeNull();
  });

  it('lists past runs with who asked and how it went', () => {
    api.view.and.returnValue(of(view({}, {
      runs: [{ id: 'a', what: 'records', trigger: 'MANUAL', requestedBy: 'admin', startedAt: '2026-12-29T09:00:00Z',
               finishedAt: '2026-12-29T09:00:20Z', status: 'SUCCEEDED', sizeBytes: 2048, message: null }],
    })));

    const { el } = render();

    const cells = [...el.querySelectorAll('tbody td')].map((c) => c.textContent!.trim());
    expect(cells.slice(1, 6)).toEqual(['Database and settings', 'admin', 'Succeeded', '2.0 KB', '20 s']);
  });

  it('shows the reason when the status cannot be read, and nothing stale', () => {
    api.view.and.returnValue(of(view()));
    const { fixture, tab, text, el } = render();
    api.view.and.returnValue(throwError(() => ({ status: 0 })));

    tab.load();
    fixture.detectChanges();

    expect(text()).toContain('could not be loaded');
    expect(el.querySelector('.cards')).toBeNull();
  });

  it('tells a non-administrator so', () => {
    api.view.and.returnValue(throwError(() => ({ status: 403 })));

    expect(render().text()).toContain('Only an administrator');
  });

  it('asks what to back up, then shows that it is waiting', () => {
    api.view.and.returnValue(of(view()));
    api.run.and.returnValue(of(view({ pending: { id: 'p', what: 'all', requestedBy: 'admin', requestedAt: '2026-12-29T10:00:00Z' } })));
    const { fixture, tab, text, el } = render();

    tab.chooseRun(el);
    const items = menu.open.calls.mostRecent().args[1];
    expect(items.map((i) => i.label)).toEqual(['Database and settings', 'MRI images', 'Everything']);
    items[2].run!();
    fixture.detectChanges();

    expect(api.run).toHaveBeenCalledOnceWith('ALL');
    expect(text()).toContain('Waiting for the server to start: Everything');
  });

  it('keeps the screen and shows the server\'s reason when a run is refused', () => {
    api.view.and.returnValue(of(view()));
    api.run.and.returnValue(throwError(() => ({ status: 409, error: { error: 'A backup is already running or waiting to start.' } })));
    const { fixture, tab, text, el } = render();

    tab.run('RECORDS');
    fixture.detectChanges();

    expect(text()).toContain('already running or waiting');
    expect(el.querySelector('.cards')).not.toBeNull();
  });

  it('reads again by itself only while a run is waiting or going on', () => {
    jasmine.clock().install();
    try {
      api.view.and.returnValue(of(view()));
      const { tab } = render();
      jasmine.clock().tick(FOLLOW_EVERY_MS);
      expect(api.view).toHaveBeenCalledTimes(1);

      tab.view.set(view({}, { running: { what: 'images', startedAt: '2026-12-29T10:00:00Z' } }));
      jasmine.clock().tick(FOLLOW_EVERY_MS);
      expect(api.view).toHaveBeenCalledTimes(2);
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('gives the settings window what is on screen and takes back what was saved', () => {
    api.view.and.returnValue(of(view()));
    const saved = view({ customised: true, config: { ...config(), records: { ...monthly('02:00'), frequency: 'DAILY' } } });
    const open = spyOn(TestBed.inject(Dialog), 'open').and.returnValue({ closed: of(saved) } as never);
    const { fixture, tab, text } = render();

    tab.openSettings();
    fixture.detectChanges();

    expect(open.calls.mostRecent().args[0]).toBe(BackupSettingsDialogComponent);
    expect(text()).toContain('Every day at 02:00');
    expect(text()).toContain('Settings saved');
  });
});

describe('BackupSettingsDialogComponent', () => {
  let api: jasmine.SpyObj<BackupApi>;
  let ref: jasmine.SpyObj<DialogRef>;

  function render(data = view()) {
    api = jasmine.createSpyObj<BackupApi>('BackupApi', ['view', 'save', 'run']);
    ref = jasmine.createSpyObj<DialogRef>('DialogRef', ['close']);
    TestBed.configureTestingModule({
      providers: [{ provide: BackupApi, useValue: api }, { provide: DialogRef, useValue: ref }, { provide: DIALOG_DATA, useValue: data }],
    });
    TestBed.inject(I18nService).setLang('en');
    const fixture = TestBed.createComponent(BackupSettingsDialogComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const click = (action: string) => { el.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click(); fixture.detectChanges(); };
    return { fixture, dialog: fixture.componentInstance, el, click };
  }

  it('offers daily for the database and saves it', () => {
    const { el, click } = render();
    const saved = view({ customised: true });
    api.save.and.returnValue(of(saved));
    expect(el.textContent).toContain('up to a month');

    click('daily');
    expect(el.textContent).not.toContain('up to a month');
    click('save');

    const sent = api.save.calls.mostRecent().args[0];
    expect(sent.records.frequency).toBe('DAILY');
    expect(sent.images.frequency).toBe('MONTHLY');
    expect(ref.close).toHaveBeenCalledOnceWith(saved);
  });

  it('does not change what the tab holds until saved', () => {
    const data = view();
    const { dialog } = render(data);

    dialog.set('records', { frequency: 'DAILY' });

    expect(data.config.records.frequency).toBe('MONTHLY');
  });

  it('has nothing to save while a saved schedule is unchanged', () => {
    const { dialog } = render(view({ customised: true }));

    expect(dialog.canSave()).toBeFalse();
    dialog.patch({ keepDays: 90 });
    expect(dialog.canSave()).toBeTrue();
  });

  it('cannot save a value out of range', () => {
    const { fixture, dialog, el } = render();

    dialog.set('images', { monthDay: 31 });
    fixture.detectChanges();
    dialog.save();

    expect(api.save).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Check the values');
  });

  it('stays open and says why when saving fails', () => {
    const { el, click } = render();
    api.save.and.returnValue(throwError(() => ({ status: 403 })));

    click('save');

    expect(ref.close).not.toHaveBeenCalled();
    expect(el.textContent).toContain('not allowed');
  });
});
