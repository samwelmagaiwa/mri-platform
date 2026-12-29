import { computed, inject, Injectable, signal } from '@angular/core';
import type { UpdateErrorCode, UpdateState } from '@desktop/desktop-api';
import { MessageService } from '../ui/messages.service';
import { DesktopBridge } from './desktop-bridge.service';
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
 * What the windows know about application updates. The main process does the work (it checks the server, downloads
 * and verifies the installer); this service mirrors its state and turns it into the two things a user does: look for
 * an update and restart to install a downloaded one.
 */
@Injectable({ providedIn: 'root' })
export class UpdateService {
  private readonly bridge = inject(DesktopBridge);
  private readonly messages = inject(MessageService);
  private readonly i18n = inject(I18nService);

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
    try {
      s = await this.bridge.checkForUpdates();
    } catch {
      await this.messages.alert(this.errorText('network'), title);
      return;
    }
    this.state.set(s);
    switch (s.status) {
      case 'ready': await this.installNow(); break;
      case 'downloading': await this.messages.alert(this.i18n.t('upd.downloading', { version: s.version ?? '' }), title); break;
      case 'error': await this.messages.alert(this.errorText(s.error), title); break;
      default: await this.messages.alert(this.i18n.t(s.unpublished ? 'upd.none' : 'upd.current', { version: s.current }), title);
    }
  }

  /** Asks, then closes the application to install the downloaded update. */
  async installNow(): Promise<void> {
    const s = this.state();
    if (s?.status !== 'ready' || !s.version) return;
    const notes = s.notes ? `\n\n${s.notes}` : '';
    const ok = await this.messages.confirm(this.i18n.t('upd.readyQ', { version: s.version, current: s.current }) + notes, this.i18n.t('m.update'), this.i18n.t('upd.install'));
    if (!ok) return;
    try {
      await this.bridge.installUpdate();
    } catch {
      await this.messages.alert(this.errorText('launch'), this.i18n.t('m.update'));
    }
  }
}
