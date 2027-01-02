import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, viewChild } from '@angular/core';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import { Injectable } from '@angular/core';
import { DialogFrameComponent } from './dialog-frame.component';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';

interface MessageData {
  title: string;
  text: string;
  kind: 'alert' | 'confirm' | 'prompt';
  value?: string;
  okLabel?: string;
  placeholder?: string;
  danger?: boolean;
  cancelLabel?: string;
  /** Cancel gets the focus, so a stray Enter or Space does not go ahead. */
  preferCancel?: boolean;
}

/** Electron has no native `prompt()`, and a bare `alert()` would not match the client's look. */
@Component({
    selector: 'pp-message-dialog',
    imports: [DialogFrameComponent, TPipe],
    changeDetection: ChangeDetectionStrategy.Eager,
    template: `
    <pp-dialog-frame [title]="data.title" (closed)="ref.close(null)">
      <div class="text">{{ data.text }}</div>
      @if (data.kind === 'prompt') {
        <input class="pp-input wide" [value]="data.value ?? ''" [placeholder]="data.placeholder ?? ''"
               (input)="value = field.value" (keydown.enter)="ref.close(value)" #field />
      }
      <ng-container footer>
        @if (data.kind !== 'alert') {
          <button type="button" class="pp-btn cancel" (click)="ref.close(null)">{{ data.cancelLabel ?? ('common.cancel' | t) }}</button>
        }
        <button type="button" class="pp-btn primary" [class.danger]="data.danger"
                (click)="ref.close(data.kind === 'prompt' ? value : true)">{{ data.okLabel ?? ('common.ok' | t) }}</button>
      </ng-container>
    </pp-dialog-frame>`,
    styles: [`.text { max-width: 420px; line-height: 1.5; white-space: pre-wrap; margin-bottom: 8px; } .wide { width: 100%; }`]
})
export class MessageDialogComponent {
  readonly data = inject<MessageData>(DIALOG_DATA);
  readonly ref = inject<DialogRef<unknown>>(DialogRef);
  value = this.data.value ?? '';
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  constructor() {
    // The `autofocus` attribute is ignored for dialogs inserted after page load.
    afterNextRender(() => { const el = this.field()?.nativeElement; el?.focus(); el?.select(); });
  }
}

@Injectable({ providedIn: 'root' })
export class MessageService {
  private readonly dialog = inject(Dialog);

  private readonly i18n = inject(I18nService);

  /** Titles and button labels default to the product name / the current language's OK and Confirm. */
  alert(text: string, title = 'MNH-MLG PACS'): Promise<void> {
    return this.show({ title, text, kind: 'alert' }).then(() => undefined);
  }

  async confirm(text: string, title = this.i18n.t('common.confirm'), okLabel = this.i18n.t('common.ok'), danger = false,
                cancel: { label?: string; preferred?: boolean } = {}): Promise<boolean> {
    const r = await this.show({ title, text, kind: 'confirm', okLabel, danger, cancelLabel: cancel.label, preferCancel: cancel.preferred });
    return r === true;
  }

  async prompt(text: string, title = 'MNH-MLG PACS', value = '', placeholder = ''): Promise<string | null> {
    const r = await this.show({ title, text, kind: 'prompt', value, placeholder });
    return typeof r === 'string' ? r : null;
  }

  private show(data: MessageData): Promise<unknown> {
    // A prompt is for typing: left to the default, the title bar's close button takes the focus, so what is typed
    // is lost and Enter closes the dialog.
    const autoFocus = data.kind === 'prompt' ? '.pp-input' : data.preferCancel ? '.pp-btn.cancel' : 'first-tabbable';
    const ref = this.dialog.open(MessageDialogComponent, { data, hasBackdrop: true, disableClose: false, autoFocus });
    return firstValueFrom(ref.closed);
  }
}
