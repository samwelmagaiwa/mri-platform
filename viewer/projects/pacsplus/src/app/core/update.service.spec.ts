import { TestBed } from '@angular/core/testing';
import type { InstallOutcome, UpdateState } from '@desktop/desktop-api';
import { MessageService } from '../ui/messages.service';
import { DesktopBridge } from './desktop-bridge.service';
import { UpdateService } from './update.service';
import { UnsavedWork } from './unsaved-work.service';
import { EN } from './i18n/en';
import { I18nService } from './i18n/i18n.service';
import { SW } from './i18n/sw';

class FakeBridge {
  initial: UpdateState = { status: 'idle', current: '1.1.0' };
  next: UpdateState = { status: 'current', current: '1.1.0' };
  checks = 0;
  installs = 0;
  installFails = false;
  checkFails = false;
  listener: ((s: UpdateState) => void) | null = null;
  getUpdateState = async () => this.initial;
  checkForUpdates = async () => { this.checks++; if (this.checkFails) throw new Error('x'); return this.next; };
  outcome: InstallOutcome = 'started';
  viewer = false;
  postponed = 0;
  installUpdate = async () => { this.installs++; if (this.installFails) throw new Error('x'); return this.outcome; };
  postponeUpdate = async () => { this.postponed++; };
  viewerOpen = async () => this.viewer;
  onUpdateState = (cb: (s: UpdateState) => void) => { this.listener = cb; return () => { this.listener = null; }; };
}

class FakeMessages {
  alerts: string[] = [];
  confirms: string[] = [];
  answer = true;
  alert = async (text: string) => { this.alerts.push(text); };
  asked: unknown[][] = [];
  confirm = async (...args: unknown[]) => { this.asked.push(args); this.confirms.push(args[0] as string); return this.answer; };
}

function setup(initial?: UpdateState) {
  const bridge = new FakeBridge();
  if (initial) bridge.initial = initial;
  const messages = new FakeMessages();
  TestBed.configureTestingModule({ providers: [{ provide: DesktopBridge, useValue: bridge }, { provide: MessageService, useValue: messages }] });
  const svc = TestBed.inject(UpdateService);
  return { svc, bridge, messages };
}
const settle = () => new Promise<void>((r) => setTimeout(r));

describe('UpdateService', () => {
  it('mirrors the state the main process reports', async () => {
    const { svc, bridge } = setup({ status: 'idle', current: '1.1.0' });
    await settle();
    expect(svc.enabled()).toBeTrue();
    expect(svc.readyVersion()).toBeNull();
    bridge.listener?.({ status: 'downloading', current: '1.1.0', version: '1.2.0', progress: 0.456 });
    expect(svc.downloading()).toEqual({ version: '1.2.0', percent: 46 });
    bridge.listener?.({ status: 'ready', current: '1.1.0', version: '1.2.0' });
    expect(svc.readyVersion()).toBe('1.2.0');
    expect(svc.downloading()).toBeNull();
  });
  it('clamps a nonsense progress value', () => {
    const { svc, bridge } = setup();
    bridge.listener?.({ status: 'downloading', current: '1.1.0', version: '1.2.0', progress: 7 });
    expect(svc.downloading()?.percent).toBe(100);
    bridge.listener?.({ status: 'downloading', current: '1.1.0', version: '1.2.0', progress: -3 });
    expect(svc.downloading()?.percent).toBe(0);
  });
  it('does not let a late initial answer overwrite a newer pushed state', async () => {
    const { svc, bridge } = setup({ status: 'idle', current: '1.1.0' });
    bridge.listener?.({ status: 'ready', current: '1.1.0', version: '1.2.0' });
    await settle();
    expect(svc.readyVersion()).toBe('1.2.0');
  });
  it('is disabled in the web version and says so without asking the server', async () => {
    const { svc, bridge, messages } = setup({ status: 'disabled', current: 'web' });
    await settle();
    expect(svc.enabled()).toBeFalse();
    await svc.checkNow();
    expect(bridge.checks).toBe(0);
    expect(messages.alerts.length).toBe(1);
  });
  it('tells the user when the application is up to date', async () => {
    const { svc, messages } = setup();
    await settle();
    await svc.checkNow();
    expect(messages.alerts[0]).toContain('1.1.0');
  });
  it('offers to install a ready update and installs when confirmed', async () => {
    const { svc, bridge, messages } = setup();
    await settle();
    bridge.next = { status: 'ready', current: '1.1.0', version: '1.2.0', notes: 'Faster loading.' };
    await svc.checkNow();
    expect(messages.confirms[0]).toContain('1.2.0');
    expect(messages.confirms[0]).toContain('Faster loading.');
    expect(bridge.installs).toBe(1);
  });
  it('installs nothing when the user chooses Later', async () => {
    const { svc, bridge, messages } = setup();
    await settle();
    messages.answer = false;
    bridge.next = { status: 'ready', current: '1.1.0', version: '1.2.0' };
    await svc.checkNow();
    expect(bridge.installs).toBe(0);
  });
  it('installNow does nothing unless an update is ready', async () => {
    const { svc, bridge, messages } = setup();
    await settle();
    await svc.installNow();
    expect(messages.confirms.length).toBe(0);
    expect(bridge.installs).toBe(0);
  });
  it('reports a failed install start instead of failing silently', async () => {
    const { svc, bridge, messages } = setup();
    await settle();
    bridge.next = { status: 'ready', current: '1.1.0', version: '1.2.0' };
    bridge.installFails = true;
    await svc.checkNow();
    expect(messages.alerts.length).toBe(1);
  });
  it('reports each failure with its own message', async () => {
    const seen = new Set<string>();
    for (const code of ['not-configured', 'network', 'signature', 'invalid', 'hash', 'disk', 'launch'] as const) {
      TestBed.resetTestingModule();
      const { svc, bridge, messages } = setup();
      await settle();
      bridge.next = { status: 'error', current: '1.1.0', error: code };
      await svc.checkNow();
      expect(messages.alerts.length).toBe(1);
      seen.add(messages.alerts[0]);
    }
    expect(seen.size).toBe(7);
  });
  it('reports an unreachable bridge as a network problem', async () => {
    const { svc, bridge, messages } = setup();
    await settle();
    bridge.checkFails = true;
    await svc.checkNow();
    expect(messages.alerts.length).toBe(1);
  });
  it('mentions a download that is still running', async () => {
    const { svc, bridge, messages } = setup();
    await settle();
    bridge.next = { status: 'downloading', current: '1.1.0', version: '1.2.0', progress: 0.2 };
    await svc.checkNow();
    expect(messages.alerts[0]).toContain('1.2.0');
    expect(bridge.installs).toBe(0);
  });
});

describe('UpdateService notice and empty server', () => {
  it('says that nothing is published rather than that the app is up to date', async () => {
    const { svc, bridge, messages } = setup();
    bridge.next = { status: 'current', current: '1.1.0', unpublished: true };
    await settle();
    await svc.checkNow();
    // In whatever language the app is in: another test may have left it switched.
    expect(messages.alerts).toEqual([TestBed.inject(I18nService).t('upd.none', { version: '1.1.0' })]);
  });

  it('announces each phase of a newer version once', async () => {
    const { svc, bridge } = setup();
    await settle();
    expect(svc.notice()).toBeNull();
    bridge.listener?.({ status: 'downloading', current: '1.1.0', version: '1.2.0', progress: 0.25 });
    expect(svc.notice()).toEqual({ version: '1.2.0', ready: false, percent: 25 });
    svc.dismiss();
    bridge.listener?.({ status: 'downloading', current: '1.1.0', version: '1.2.0', progress: 0.9 });
    expect(svc.notice()).toBeNull();
    bridge.listener?.({ status: 'ready', current: '1.1.0', version: '1.2.0' });
    expect(svc.notice()?.ready).toBeTrue();
    svc.dismiss();
    expect(svc.notice()).toBeNull();
    expect(svc.readyVersion()).withContext('the status bar button stays').toBe('1.2.0');
  });
});

describe('UpdateService popup', () => {
  const ready: UpdateState = { status: 'ready', current: '1.1.0', version: '1.2.0' };
  const start = async () => {
    const t = setup();
    await settle();
    t.bridge.listener?.(ready);
    return t;
  };
  const t9n = () => TestBed.inject(I18nService);

  it('asks once per version, with Later preselected', async () => {
    const t = await start();
    await t.svc.offerWhenFree();
    await t.svc.offerWhenFree();
    expect(t.messages.asked.length).toBe(1);
    expect(t.messages.asked[0][4]).toEqual({ label: t9n().t('upd.later'), preferred: true });
    expect(t.bridge.installs).toBe(1);
    t.bridge.listener?.({ ...ready, version: '1.3.0' });
    await t.svc.offerWhenFree();
    expect(t.messages.asked.length).toBe(2);
  });
  it('lets the user carry on: Later installs nothing and takes the card away', async () => {
    const t = await start();
    t.messages.answer = false;
    await t.svc.offerWhenFree();
    expect(t.bridge.installs).toBe(0);
    expect(t.svc.notice()).toBeNull();
    expect(t.svc.readyVersion()).withContext('the status bar button stays').toBe('1.2.0');
  });
  it('waits while a report is not saved', async () => {
    const t = await start();
    const unsaved = TestBed.inject(UnsavedWork);
    unsaved.report.set(true);
    await t.svc.offerWhenFree();
    expect(t.messages.asked.length).toBe(0);
    await t.svc.installNow();
    expect(t.messages.alerts).toEqual([t9n().t('upd.unsaved')]);
    expect(t.bridge.installs).toBe(0);
    unsaved.report.set(false);
    await t.svc.offerWhenFree();
    expect(t.bridge.installs).toBe(1);
  });
  it('waits while the image viewer is open', async () => {
    const t = await start();
    t.bridge.viewer = true;
    await t.svc.offerWhenFree();
    expect(t.messages.asked.length).toBe(0);
    t.bridge.viewer = false;
    await t.svc.offerWhenFree();
    expect(t.messages.asked.length).toBe(1);
  });
  it('says to close the image viewer when the application refuses to restart over it', async () => {
    const t = await start();
    t.bridge.outcome = 'viewer-open';
    await t.svc.installNow();
    expect(t.messages.alerts).toEqual([t9n().t('upd.viewerOpen')]);
  });
});

describe('UpdateService loading screen', () => {
  const downloading: UpdateState = { status: 'downloading', current: '1.1.0', version: '1.2.0', progress: 0.4 };

  it('stays away for a download nobody is waiting for', async () => {
    const { svc, bridge } = setup();
    await settle();
    bridge.listener?.(downloading);
    expect(svc.banner()).toBeNull();
  });
  it('shows the real progress at start-up, until the user chooses to carry on', async () => {
    const { svc, bridge } = setup();
    await settle();
    bridge.listener?.({ ...downloading, onOpen: true });
    expect(svc.banner()).toEqual({ installing: false, version: '1.2.0', percent: 40 });
    svc.continueWorking();
    expect(bridge.postponed).toBe(1);
  });
  it('shows a download the user asked for, until they carry on', async () => {
    const { svc, bridge } = setup();
    await settle();
    let finish: (s: UpdateState) => void = () => {};
    bridge.checkForUpdates = () => new Promise<UpdateState>((r) => { finish = r; });
    const checking = svc.checkNow();
    bridge.listener?.(downloading);
    expect(svc.banner()?.percent).toBe(40);
    svc.continueWorking();
    expect(svc.banner()).toBeNull();
    finish({ status: 'current', current: '1.1.0' });
    await checking;
  });
  it('shows the installation', async () => {
    const { svc, bridge } = setup();
    await settle();
    bridge.listener?.({ status: 'installing', current: '1.1.0', version: '1.2.0' });
    expect(svc.banner()).toEqual({ installing: true, version: '1.2.0', percent: null });
  });
});

describe('update texts', () => {
  const keys = Object.keys(EN).filter((k) => k.startsWith('upd.'));
  it('exist in both languages with the same placeholders', () => {
    expect(keys.length).toBeGreaterThan(10);
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const k of keys) {
      const sw = (SW as Record<string, string>)[k];
      expect(sw).withContext(k).toBeTruthy();
      expect(holes(sw)).withContext(k).toBe(holes((EN as Record<string, string>)[k]));
    }
  });
});
