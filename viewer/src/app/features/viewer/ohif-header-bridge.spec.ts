import { NgZone } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OhifHeaderActions, OhifHeaderBridge } from './ohif-header-bridge';

/** The parts of OHIF's ui-next Header the bridge relies on. */
const HEADER_HTML = `
  <div class="relative" style="position:relative;width:1200px;height:48px">
    <div class="absolute" style="position:absolute;left:0;display:flex">
      <div data-cy="return-to-work-list" style="width:60px">logo</div>
    </div>
    <div class="left-1/2" style="position:absolute;left:600px;width:300px;margin-left:0 !important">tools</div>
  </div>`;

/** Lets MutationObserver callbacks and the frame the bridge batches them into run. */
const flush = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

describe('OhifHeaderBridge', () => {
  let iframe: HTMLIFrameElement;
  let doc: Document;
  let actions: jasmine.SpyObj<OhifHeaderActions>;
  let bridge: OhifHeaderBridge;

  beforeEach(() => {
    iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;left:40px;top:30px;width:1300px;height:200px;border:0';
    document.body.append(iframe);
    doc = iframe.contentDocument!;
    actions = jasmine.createSpyObj<OhifHeaderActions>('actions', ['back', 'openFindings', 'toggleAi']);
    bridge = new OhifHeaderBridge(actions, TestBed.inject(NgZone));
  });

  afterEach(() => {
    bridge.detach();
    iframe.remove();
  });

  const nav = () => doc.getElementById('mnh-platform-nav');
  const btn = (cls: string) => doc.querySelector<HTMLButtonElement>(`#mnh-platform-nav .${cls}`)!;

  it('puts the buttons right after OHIF\'s logo block', () => {
    doc.body.innerHTML = HEADER_HTML;
    bridge.attach(iframe);

    expect(bridge.placed()).toBeTrue();
    expect(doc.querySelector('[data-cy="return-to-work-list"]')!.nextElementSibling).toBe(nav());
    expect(doc.getElementById('mnh-platform-nav-style')).not.toBeNull();
  });

  it('waits for OHIF to render its header', async () => {
    bridge.attach(iframe);
    expect(bridge.placed()).toBeFalse();

    doc.body.innerHTML = HEADER_HTML;
    await flush();

    expect(bridge.placed()).toBeTrue();
    expect(nav()).not.toBeNull();
  });

  it('puts the buttons back when OHIF re-renders its header', async () => {
    doc.body.innerHTML = HEADER_HTML;
    bridge.attach(iframe);
    nav()!.remove();
    await flush();

    expect(nav()).not.toBeNull();
    expect(bridge.placed()).toBeTrue();
  });

  it('runs the page\'s actions from the buttons', () => {
    doc.body.innerHTML = HEADER_HTML;
    bridge.attach(iframe);
    bridge.update({ findings: true, ai: 'ready', aiMenuOpen: false });

    btn('mnh-nav__back').click();
    btn('mnh-nav__findings').click();
    btn('mnh-nav__ai').click();

    expect(actions.back).toHaveBeenCalledTimes(1);
    expect(actions.openFindings).toHaveBeenCalledTimes(1);
    expect(actions.toggleAi).toHaveBeenCalledTimes(1);
  });

  it('gives the Run AI button\'s position in the page, not inside OHIF', () => {
    doc.body.innerHTML = HEADER_HTML;
    bridge.attach(iframe);
    bridge.update({ findings: false, ai: 'ready', aiMenuOpen: false });

    const ai = btn('mnh-nav__ai');
    const inside = ai.getBoundingClientRect();
    ai.click();

    const anchor = actions.toggleAi.calls.mostRecent().args[0];
    expect(anchor.x).toBeCloseTo(inside.x + 40, 0);
    expect(anchor.y).toBeCloseTo(inside.y + 30, 0);
  });

  it('shows only the buttons that apply', () => {
    doc.body.innerHTML = HEADER_HTML;
    bridge.attach(iframe);

    bridge.update({ findings: false, ai: 'hidden', aiMenuOpen: false });
    expect(btn('mnh-nav__findings').hidden).toBeTrue();
    expect(btn('mnh-nav__ai').hidden).toBeTrue();

    bridge.update({ findings: true, ai: 'ready', aiMenuOpen: true });
    expect(btn('mnh-nav__findings').hidden).toBeFalse();
    expect(btn('mnh-nav__ai').hidden).toBeFalse();
    expect(btn('mnh-nav__ai').getAttribute('aria-expanded')).toBe('true');
  });

  it('shows a running AI job as a disabled button', () => {
    doc.body.innerHTML = HEADER_HTML;
    bridge.attach(iframe);

    bridge.update({ findings: false, ai: 'running', aiMenuOpen: false });
    expect(btn('mnh-nav__ai').disabled).toBeTrue();
    expect(btn('mnh-nav__ai').textContent).toContain('AI running…');

    bridge.update({ findings: false, ai: 'ready', aiMenuOpen: false });
    expect(btn('mnh-nav__ai').disabled).toBeFalse();
    expect(btn('mnh-nav__ai').textContent).toContain('Run AI');
  });

  it('drops the labels when the buttons would reach OHIF\'s tools', () => {
    doc.body.innerHTML = HEADER_HTML.replace('left:600px', 'left:150px');
    bridge.attach(iframe);
    bridge.update({ findings: true, ai: 'ready', aiMenuOpen: false });

    expect(nav()!.classList).toContain('mnh-nav--compact');
  });

  it('moves OHIF\'s tools right when dropping the labels is not enough', () => {
    doc.body.innerHTML = HEADER_HTML.replace('left:600px', 'left:70px');
    bridge.attach(iframe);
    bridge.update({ findings: true, ai: 'ready', aiMenuOpen: false });

    const tools = doc.querySelector<HTMLElement>('.left-1\\/2')!;
    expect(nav()!.classList).toContain('mnh-nav--compact');
    expect(parseFloat(tools.style.getPropertyValue('translate'))).toBeGreaterThan(0);
    expect(nav()!.getBoundingClientRect().right).toBeLessThanOrEqual(tools.getBoundingClientRect().left);
  });

  it('fits again when OHIF\'s tools appear after the buttons', async () => {
    doc.body.innerHTML = HEADER_HTML.replace(/<div class="left-1\/2"[^>]*>tools<\/div>/, '');
    bridge.attach(iframe);
    bridge.update({ findings: true, ai: 'ready', aiMenuOpen: false });
    expect(nav()!.classList).not.toContain('mnh-nav--compact');

    const tools = doc.createElement('div');
    tools.className = 'left-1/2';
    tools.style.cssText = 'position:absolute;left:150px;width:300px';
    doc.querySelector('.relative')!.append(tools);
    await flush();

    expect(nav()!.classList).toContain('mnh-nav--compact');
  });

  it('puts OHIF\'s tools back on detach', () => {
    doc.body.innerHTML = HEADER_HTML.replace('left:600px', 'left:70px');
    bridge.attach(iframe);
    bridge.update({ findings: true, ai: 'ready', aiMenuOpen: false });
    bridge.detach();

    expect(doc.querySelector<HTMLElement>('.left-1\\/2')!.style.getPropertyValue('translate')).toBe('');
  });

  it('keeps the labels when there is room', () => {
    doc.body.innerHTML = HEADER_HTML;
    bridge.attach(iframe);
    bridge.update({ findings: true, ai: 'ready', aiMenuOpen: false });

    expect(nav()!.classList).not.toContain('mnh-nav--compact');
  });

  it('takes the buttons out again on detach', () => {
    doc.body.innerHTML = HEADER_HTML;
    bridge.attach(iframe);
    bridge.detach();

    expect(nav()).toBeNull();
    expect(bridge.placed()).toBeFalse();
  });

  it('leaves the page\'s own bar in place when OHIF cannot be reached', () => {
    const crossOrigin = {
      get contentDocument(): Document { throw new DOMException('Blocked', 'SecurityError'); },
    } as unknown as HTMLIFrameElement;

    expect(() => bridge.attach(crossOrigin)).not.toThrow();
    expect(bridge.placed()).toBeFalse();
  });
});
