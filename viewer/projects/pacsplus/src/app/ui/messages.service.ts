import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import { Injectable } from '@angular/core';
import { DialogFrameComponent } from './dialog-frame.component';

interface MessageData {
  title: string;
  text: string;
  kind: 'alert' | 'confirm' | 'prompt';
  value?: string;
  okLabel?: string;
  placeholder?: string;
  danger?: boolean;
}

/** Electron has no native `prompt()`, and a bare `alert()` would not match the client's look. */
@Component({
  selector: 'pp-message-dialog',
  standalone: true,
  imports: [DialogFrameComponent, FormsModule],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="data.title" (closed)="ref.close(null)">
      <div class="text">{{ data.text }}</div>
      @if (data.kind === 'prompt') {
        <input class="pp-input wide" [(ngModel)]="value" [placeholder]="data.placeholder ?? ''"
               (keydown.enter)="ref.close(value)" #field />
      }
      <ng-container footer>
        @if (data.kind !== 'alert') { <button type="button" class="pp-btn" (click)="ref.close(null)">Cancel</button> }
        <button type="button" class="pp-btn primary" [class.danger]="data.danger"
                (click)="ref.close(data.kind === 'prompt' ? value : true)">{{ data.okLabel ?? 'OK' }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.text { max-width: 420px; line-height: 1.5; white-space: pre-wrap; margin-bottom: 8px; } .wide { width: 100%; }`],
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

  alert(text: string, title = 'MNH PACS'): Promise<void> {
    return this.show({ title, text, kind: 'alert' }).then(() => undefined);
  }

  async confirm(text: string, title = 'Confirm', okLabel = 'OK', danger = false): Promise<boolean> {
    return (await this.show({ title, text, kind: 'confirm', okLabel, danger })) === true;
  }

  async prompt(text: string, title = 'MNH PACS', value = '', placeholder = ''): Promise<string | null> {
    const r = await this.show({ title, text, kind: 'prompt', value, placeholder });
    return typeof r === 'string' ? r : null;
  }

  private show(data: MessageData): Promise<unknown> {
    const ref = this.dialog.open(MessageDialogComponent, { data, hasBackdrop: true, disableClose: false, autoFocus: 'first-tabbable' });
    return firstValueFrom(ref.closed);
  }
}
