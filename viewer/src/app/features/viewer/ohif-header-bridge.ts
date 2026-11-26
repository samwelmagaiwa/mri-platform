import { NgZone, signal } from '@angular/core';

/** What the platform buttons in OHIF's header should show. */
export interface OhifHeaderState {
  /** AI results exist: show "AI Findings". */
  findings: boolean;
  /** 'hidden' = this user/study cannot run AI; 'running' = a job is queued or running. */
  ai: 'hidden' | 'ready' | 'running';
  /** The model picker is open (Run AI shows as pressed). */
  aiMenuOpen: boolean;
}

/** What the buttons do; called inside the Angular zone. */
export interface OhifHeaderActions {
  back(): void;
  openFindings(): void;
  /** `anchor` is the Run AI button's box in this window's coordinates, for placing the picker. */
  toggleAi(anchor: DOMRect): void;
}

/** OHIF (ui-next Header) marks its left logo block with this; our buttons go right after it. */
const ANCHOR_SELECTOR = '[data-cy="return-to-work-list"]';
/** OHIF's centred tool row inside the header. */
const TOOLBAR_SELECTOR = '.left-1\\/2';
const ROOT_ID = 'mnh-platform-nav';
const STYLE_ID = 'mnh-platform-nav-style';
/** Space kept between our buttons and OHIF's centred tools before labels are dropped. */
const MIN_GAP_PX = 16;

const ICONS = {
  back: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M10 3L5 8L10 13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  findings: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="1" y="2" width="5" height="10" rx="1" stroke="currentColor" stroke-width="1.2"/><rect x="8" y="2" width="5" height="10" rx="1" stroke="currentColor" stroke-width="1.2"/><circle cx="10.5" cy="6" r="1.4" fill="currentColor"/></svg>',
  ai: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1L8.5 5.5H13L9.5 8.5L11 13L7 10L3 13L4.5 8.5L1 5.5H5.5L7 1Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  spinner: '<span class="mnh-nav__spin" aria-hidden="true"></span>',
};

const STYLES = `
#${ROOT_ID} { display: flex; align-items: center; gap: 6px; margin-left: 4px; }
#${ROOT_ID} .mnh-nav__btn {
  display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px;
  border-radius: 6px; border: 1px solid transparent; background: transparent;
  font-family: inherit; font-size: 12px; font-weight: 600; line-height: 1; white-space: nowrap; cursor: pointer;
  transition: background .15s, color .15s, border-color .15s;
}
#${ROOT_ID} .mnh-nav__btn:focus-visible { outline: 2px solid #4fa3e8; outline-offset: 1px; }
#${ROOT_ID} .mnh-nav__btn svg { flex: none; }
#${ROOT_ID} .mnh-nav__back { color: #c8d8e8; background: rgba(255,255,255,.07); border-color: rgba(255,255,255,.14); }
#${ROOT_ID} .mnh-nav__back:hover { color: #fff; background: rgba(255,255,255,.14); }
#${ROOT_ID} .mnh-nav__findings { color: #d1c4e9; background: rgba(94,53,177,.25); border-color: rgba(179,136,255,.6); }
#${ROOT_ID} .mnh-nav__findings:hover { color: #fff; background: rgba(94,53,177,.45); }
#${ROOT_ID} .mnh-nav__ai { color: #ffa000; background: rgba(255,160,0,.1); border-color: rgba(255,160,0,.35); }
#${ROOT_ID} .mnh-nav__ai:hover:not(:disabled), #${ROOT_ID} .mnh-nav__ai[aria-expanded="true"] { background: rgba(255,160,0,.22); }
#${ROOT_ID} .mnh-nav__ai:disabled { cursor: default; opacity: .85; }
#${ROOT_ID} .mnh-nav__spin {
  width: 12px; height: 12px; border-radius: 50%; border: 2px solid rgba(255,160,0,.3);
  border-top-color: #ffa000; animation: mnh-nav-spin .9s linear infinite;
}
#${ROOT_ID}[hidden], #${ROOT_ID} [hidden] { display: none !important; }
#${ROOT_ID}.mnh-nav--compact .mnh-nav__label { display: none; }
#${ROOT_ID}.mnh-nav--compact .mnh-nav__btn { padding: 0 8px; }
@keyframes mnh-nav-spin { to { transform: rotate(360deg); } }
`;

/**
 * Puts the platform's viewer buttons (back to the worklist, AI Findings, Run AI) into
 * OHIF's own header, so the viewer has a single top row instead of two.
 *
 * OHIF is served from the same origin as this app, so its document is reachable through
 * the iframe; nothing in OHIF's build has to change. The buttons are re-inserted if OHIF
 * re-renders its header, and drop their labels when the header is too narrow for them
 * next to OHIF's centred tools. When OHIF cannot be reached (another origin, e.g. `ng serve`)
 * or its header is not found, {@link placed} stays false and the page keeps its own bar.
 */
export class OhifHeaderBridge {
  /** True while the buttons are in OHIF's header. */
  readonly placed = signal(false);

  private doc: Document | null = null;
  private observer: MutationObserver | null = null;
  private resizeTarget: Window | null = null;
  private readonly onResize = () => this.fit();
  private state: OhifHeaderState = { findings: false, ai: 'hidden', aiMenuOpen: false };
  private root: HTMLElement | null = null;
  private findingsBtn: HTMLButtonElement | null = null;
  private aiBtn: HTMLButtonElement | null = null;

  constructor(private readonly actions: OhifHeaderActions, private readonly zone: NgZone) {}

  /** Call on every iframe `load` (a new OHIF document each time). */
  attach(iframe: HTMLIFrameElement): void {
    this.detach();
    let doc: Document | null;
    try {
      doc = iframe.contentDocument;
    } catch {
      doc = null; // cross-origin: keep the page's own bar
    }
    if (!doc?.body) return;

    this.doc = doc;
    this.root = this.build(doc);
    this.ensureStyle(doc);

    // OHIF renders its header after loading the study, and may re-render it later.
    this.observer = new MutationObserver(() => this.place());
    this.observer.observe(doc.body, { childList: true, subtree: true });
    this.resizeTarget = doc.defaultView;
    this.resizeTarget?.addEventListener('resize', this.onResize);
    this.place();
  }

  update(state: OhifHeaderState): void {
    this.state = state;
    this.render();
  }

  detach(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.resizeTarget?.removeEventListener('resize', this.onResize);
    this.resizeTarget = null;
    this.root?.remove();
    this.root = this.findingsBtn = this.aiBtn = null;
    this.doc = null;
    this.placed.set(false);
  }

  /** Inserts the buttons after OHIF's logo block, if the header is there and they are not. */
  private place(): void {
    const doc = this.doc;
    const root = this.root;
    if (!doc || !root) return;

    if (!root.isConnected) {
      const anchor = doc.querySelector(ANCHOR_SELECTOR);
      if (!anchor?.parentElement) {
        this.setPlaced(false);
        return;
      }
      anchor.after(root);
      this.ensureStyle(doc);
      this.fit();
    }
    this.setPlaced(true);
  }

  private setPlaced(value: boolean): void {
    if (this.placed() !== value) this.zone.run(() => this.placed.set(value));
  }

  private build(doc: Document): HTMLElement {
    const root = doc.createElement('div');
    root.id = ROOT_ID;
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'MRI platform');

    root.append(
      this.button(doc, 'mnh-nav__back', ICONS.back, 'Worklist', 'Return to the worklist',
        () => this.actions.back()),
    );
    this.findingsBtn = this.button(doc, 'mnh-nav__findings', ICONS.findings, 'AI Findings',
      'Original vs AI findings in colour, slice by slice', () => this.actions.openFindings());
    this.aiBtn = this.button(doc, 'mnh-nav__ai', ICONS.ai, 'Run AI', 'Choose which AI models to run',
      (btn) => this.actions.toggleAi(this.boxInPage(btn)));
    this.aiBtn.setAttribute('aria-haspopup', 'dialog');
    root.append(this.findingsBtn, this.aiBtn);

    this.root = root;
    this.render();
    return root;
  }

  private button(doc: Document, cls: string, icon: string, label: string, title: string,
                 onClick: (btn: HTMLButtonElement) => void): HTMLButtonElement {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = `mnh-nav__btn ${cls}`;
    btn.title = title;
    btn.setAttribute('aria-label', label);
    this.setContent(btn, icon, label);
    // Listeners on the iframe's document are outside Angular's zone.
    btn.addEventListener('click', () => this.zone.run(() => onClick(btn)));
    return btn;
  }

  private setContent(btn: HTMLButtonElement, icon: string, label: string): void {
    // Icons are constants above; the label goes in as text.
    btn.innerHTML = icon;
    const span = btn.ownerDocument.createElement('span');
    span.className = 'mnh-nav__label';
    span.textContent = label;
    btn.append(span);
  }

  private render(): void {
    const { findingsBtn, aiBtn } = this;
    if (!findingsBtn || !aiBtn) return;
    const { findings, ai, aiMenuOpen } = this.state;

    findingsBtn.hidden = !findings;
    aiBtn.hidden = ai === 'hidden';
    aiBtn.disabled = ai === 'running';
    aiBtn.setAttribute('aria-expanded', String(aiMenuOpen));

    const running = ai === 'running';
    if (aiBtn.dataset['running'] !== String(running)) {
      aiBtn.dataset['running'] = String(running);
      const label = running ? 'AI running…' : 'Run AI';
      this.setContent(aiBtn, running ? ICONS.spinner : ICONS.ai, label);
      aiBtn.setAttribute('aria-label', label);
      aiBtn.title = running ? 'AI analysis running…' : 'Choose which AI models to run';
    }
    this.fit();
  }

  /** Drops the labels when the buttons would run into OHIF's centred tools. */
  private fit(): void {
    const root = this.root;
    if (!root?.isConnected) return;
    root.classList.remove('mnh-nav--compact');
    const tools = root.closest('.relative')?.querySelector(TOOLBAR_SELECTOR);
    if (!tools) return;
    const overlaps = root.getBoundingClientRect().right + MIN_GAP_PX > tools.getBoundingClientRect().left;
    root.classList.toggle('mnh-nav--compact', overlaps);
  }

  /** The element's box in the parent page: its box inside OHIF moved by the iframe's offset. */
  private boxInPage(el: HTMLElement): DOMRect {
    const inner = el.getBoundingClientRect();
    const frame = el.ownerDocument.defaultView?.frameElement?.getBoundingClientRect();
    return new DOMRect(inner.x + (frame?.x ?? 0), inner.y + (frame?.y ?? 0), inner.width, inner.height);
  }

  private ensureStyle(doc: Document): void {
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLES;
    (doc.head ?? doc.body).append(style);
  }
}
