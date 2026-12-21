import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { composeSheet } from './print-sheet';

export interface PrintDialogData {
  stage: HTMLElement;
}

/** Print preview of the visible tiles, with orientation and overlay options, then the system print dialog. */
@Component({
  selector: 'pp-print-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame title="Print" (closed)="ref.close()">
      <div class="wrap">
        <div class="opts">
          <label for="ori">Orientation</label>
          <select id="ori" class="pp-select" [ngModel]="landscape()" (ngModelChange)="landscape.set($event === true || $event === 'true')">
            <option [ngValue]="true">Landscape</option>
            <option [ngValue]="false">Portrait</option>
          </select>
          <label class="chk"><input type="checkbox" [ngModel]="overlay()" (ngModelChange)="setOverlay($event)" /> Patient and image information</label>
          <p class="hint">Prints what is on screen: every tile with its annotations and AI findings. The printer's own dialog follows.</p>
        </div>
        <div class="page" [class.land]="landscape()" [class.port]="!landscape()">
          @if (preview(); as src) { <img [src]="src" alt="Print preview" /> }
          @else if (failed()) { <span class="msg">Nothing to print.</span> }
          @else { <span class="msg">Preparing preview…</span> }
        </div>
      </div>
      <ng-container footer>
        <span class="err" role="alert">{{ error() }}</span>
        <button type="button" class="pp-btn" (click)="ref.close()">Cancel</button>
        <button type="button" class="pp-btn primary" [disabled]="!preview() || busy()" (click)="print()">Print…</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`
    .wrap { display: flex; gap: 14px; }
    .opts { width: 210px; display: flex; flex-direction: column; gap: 6px; }
    .opts label { color: var(--pp-text-dim); }
    .opts .chk { color: var(--pp-text); display: flex; gap: 6px; align-items: center; margin-top: 8px; }
    .hint { color: var(--pp-text-dim); margin: 10px 0 0; line-height: 1.4; }
    .page { background: #000; border: 1px solid #000; box-shadow: 0 0 0 1px #5a5c61, 0 4px 16px rgba(0,0,0,.6); display: grid; place-items: center; overflow: hidden; }
    .page.land { width: 560px; height: 396px; }
    .page.port { width: 340px; height: 480px; }
    .page img { width: 100%; height: 100%; object-fit: contain; }
    .msg { color: var(--pp-text-dim); }
    .err { flex: 1; color: #ff9c98; align-self: center; }
  `],
})
export class PrintDialogComponent implements OnInit {
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly data = inject<PrintDialogData>(DIALOG_DATA);
  private readonly bridge = inject(DesktopBridge);

  readonly landscape = signal(true);
  readonly overlay = signal(true);
  readonly preview = signal('');
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  private sheet: HTMLCanvasElement | null = null;

  ngOnInit(): void {
    void this.render();
  }

  setOverlay(v: boolean): void {
    this.overlay.set(!!v);
    void this.render();
  }

  private async render(): Promise<void> {
    this.preview.set('');
    this.sheet = await composeSheet(this.data.stage, { overlay: this.overlay() });
    this.failed.set(!this.sheet);
    if (this.sheet) this.preview.set(this.sheet.toDataURL('image/png'));
  }

  async print(): Promise<void> {
    const url = this.preview();
    if (!url) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.bridge.printImage(url, this.landscape());
      this.ref.close();
    } catch {
      this.error.set('The page could not be sent to the printer.');
    } finally {
      this.busy.set(false);
    }
  }
}
