import { computed, inject, Injectable, signal } from '@angular/core';
import type { UpdateErrorCode, UpdateState } from '@desktop/desktop-api';
import { MessageService } from '../ui/messages.service';
import { DesktopBridge } from './desktop-bridge.service';
import { UnsavedWork } from './unsaved-work.service';
import { I18nService } from './i18n/i18n.service';
import type { TranslationKey } from './i18n/en';

const ERROR_TEXT: Record<UpdateErrorCode, TranslationKey> = {
  'not-configured': 'upd.errNotConfigured',
  network: 'upd.errNetwork',
  signature: 'upd.errSignature',
  invalid: 'upd.errInvalid',
  'too-large': 'upd.errInvalid',
  hash: 'upd.errHash',
  disk: 'upd.errDisk',
  launch: 'upd.errLaunch',
};

/**
 * What the windows know about application updates. The main process does the work (it checks the server, downloads,
 * verifies and installs); this service mirrors its state and decides what the user is shown: the question once a new
 * version is ready, and the loading screen while it is fetched at start-up or installed.
 */
@Injectable({ providedIn: 'root' })
export class UpdateService {
  private readonly bridge = inject(DesktopBridge);
  private readonly messages = inject(MessageService);
  private readonly i18n = inject(I18nService);
  private readonly unsaved = inject(UnsavedWork);

  readonly state = signal<UpdateState | null>(null);
  /** The version that can be installed now, or null. */
  readonly readyVersion = computed(() => {
    const s = this.state();
    return s?.status === 'ready' && s.version ? s.version : null;
  });
  /** The download in progress (percent 0..100), else null. */
  readonly downloading = computed(() => {
    const s = this.state();
    return s?.status === 'downloading' ? { version: s.version ?? '', percent: Math.round(Math.min(1, Math.max(0, s.progress ?? 0)) * 100) } : null;
  });
  readonly enabled = computed(() => {
    const s = this.state();
    return !!s && s.status !== 'disabled';
  });

  readonly checking = computed(() => this.state()?.status === 'checking');
  readonly current = computed(() => this.state()?.current ?? '');

  /** The user chose "Check for updates" and is waiting for the download. */
  private readonly waiting = signal(false);
  /** What the full-screen loader says, or null. A download that nobody is waiting for stays out of the way. */
  readonly banner = computed(() => {
    const s = this.state();
    if (s?.status === 'installing') return { installing: true, version: s.version ?? '', percent: null };
    const d = this.downloading();
    return d && (s?.onOpen || this.waiting()) ? { installing: false, version: d.version, percent: d.percent } : null;
  });

  /** Leaves the loading screen; the download goes on and the question comes when it is done. */
  continueWorking(): void {
    this.waiting.set(false);
    void this.bridge.postponeUpdate().catch(() => undefined);
  }

  private readonly dismissed = signal('');
  /** The newer version to tell the user about until they choose Later; it is announced again once it can be installed. */
  readonly notice = computed(() => {
    const s = this.state();
    if (!s?.version || (s.status !== 'ready' && s.status !== 'downloading')) return null;
    if (this.dismissed() === `${s.version}:${s.status}`) return null;
    return { version: s.version, ready: s.status === 'ready', percent: this.downloading()?.percent ?? 100 };
  });

  dismiss(): void {
    const s = this.state();
    if (s) this.dismissed.set(`${s.version}:${s.status}`);
  }

  constructor() {
    this.bridge.onUpdateState((s) => this.state.set(s));
    void this.bridge.getUpdateState().then((s) => this.state.update((cur) => cur ?? s)).catch(() => undefined);
  }

  errorText(code: UpdateErrorCode | undefined): string {
    return this.i18n.t(code ? ERROR_TEXT[code] ?? 'upd.errNetwork' : 'upd.errNetwork');
  }

  /** The "Check for updates" command: asks the server, then tells the user what it found. */
  async checkNow(): Promise<void> {
    const title = this.i18n.t('m.update');
    if (!this.enabled()) { await this.messages.alert(this.i18n.t('upd.disabled'), title); return; }
    let s: UpdateState;
    this.waiting.set(true);
    try {
      s = await this.bridge.checkForUpdates();
    } catch {
      await this.messages.alert(this.errorText('network'), title);
      return;
    } finally {
      this.waiting.set(false);
    }
    this.state.set(s);
    switch (s.status) {
      case 'ready': await this.installNow(); break;
      case 'downloading': await this.messages.alert(this.i18n.t('upd.downloading', { version: s.version ?? '' }), title); break;
      case 'error': await this.messages.alert(this.errorText(s.error), title); break;
      default: await this.messages.alert(this.i18n.t(s.unpublished ? 'upd.none' : 'upd.current', { version: s.current }), title);
    }
  }

  /** Versions already asked about in this run. */
  private readonly asked = new Set<string>();
  /** The question is on screen. */
  readonly asking = signal(false);

  /** Asks about a ready update once, when that interrupts nothing. Call again whenever something may have closed. */
  async offerWhenFree(): Promise<void> {
    const free = (): string | null => {
      const v = this.readyVersion();
      return v && !this.asking() && !this.asked.has(v) && !this.unsaved.report() ? v : null;
    };
    if (!free()) return;
    const viewer = await this.bridge.viewerOpen().catch(() => true);
    if (!viewer && free()) await this.installNow();
  }

  /** Asks, then closes the application to install the downloaded update. */
  async installNow(): Promise<void> {
    const s = this.state();
    if (s?.status !== 'ready' || !s.version || this.asking()) return;
    const title = this.i18n.t('upd.readyTitle');
    if (this.unsaved.report()) { await this.messages.alert(this.i18n.t('upd.unsaved'), title); return; }
    this.asking.set(true);
    this.asked.add(s.version);
    try {
      const notes = s.notes ? `\n\n${s.notes}` : '';
      const ok = await this.messages.confirm(
        this.i18n.t('upd.readyQ', { version: s.version, current: s.current }) + notes,
        title, this.i18n.t('upd.now'), false, { label: this.i18n.t('upd.later'), preferred: true });
      if (!ok) { this.dismiss(); return; }
      if ((await this.bridge.installUpdate()) === 'viewer-open') await this.messages.alert(this.i18n.t('upd.viewerOpen'), title);
    } catch {
      await this.messages.alert(this.errorText('launch'), title);
    } finally {
      this.asking.set(false);
    }
  }
}
