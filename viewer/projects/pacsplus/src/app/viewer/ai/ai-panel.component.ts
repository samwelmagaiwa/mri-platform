import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { IconComponent } from '../../ui/icon.component';
import { AiFindings, AiSegmentView, ExamFindings } from './ai-findings.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t.pipe';

/** Right-hand panel listing the AI findings of the exam with per-finding visibility, locate and overlay style. */
@Component({
  selector: 'pp-ai-panel',
  standalone: true,
  imports: [IconComponent, DecimalPipe, TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <span class="badge"><pp-icon name="ai" /></span>
      <div class="ht">
        <strong>{{ 'ai.title' | t }}</strong>
        @if (ai.current(); as f) { <span class="sub">{{ subtitle(f) }}</span> }
      </div>
      <button type="button" class="x" [attr.aria-label]="'ai.closePanel' | t" [title]="'common.close' | t" (click)="ai.panelOpen.set(false)"><pp-icon name="close" /></button>
    </header>

    @if (ai.current(); as f) {
      <div class="master">
        <label class="sw" [class.on]="ai.visible()">
          <input type="checkbox" [checked]="ai.visible()" (change)="ai.visible.set(!ai.visible())" />
          <span class="knob"></span>
          <span>{{ 'ai.showOverlay' | t }}</span>
        </label>
        <span class="count">{{ (f.segments.length === 1 ? 'ai.findingOne' : 'ai.findingMany') | t: { n: f.segments.length } }}</span>
      </div>

      <ul class="list">
        @for (s of f.segments; track s.number) {
          <li [class.off]="ai.hidden().has(s.number)" [style.--c]="s.color">
            <span class="dot"></span>
            <div class="meta">
              <span class="name" [title]="s.label">{{ s.label }}</span>
              <span class="det">{{ detail(s) }}</span>
            </div>
            <button type="button" class="ib" [title]="(ai.hidden().has(s.number) ? 'ai.show' : 'ai.hide') | t" [attr.aria-label]="(ai.hidden().has(s.number) ? 'ai.showNamed' : 'ai.hideNamed') | t: { name: s.label }" (click)="ai.toggleSegment(s.number)">
              <pp-icon [name]="ai.hidden().has(s.number) ? 'eye-off' : 'eye'" />
            </button>
            <button type="button" class="ib go" [title]="'ai.goTo' | t" [attr.aria-label]="'ai.goToNamed' | t: { name: s.label }" [disabled]="!s.sopUids.length" (click)="locate(s)">
              <pp-icon name="locate" />
            </button>
          </li>
        }
      </ul>

      <section class="ctl">
        <div class="row">
          <span class="lbl">{{ 'ai.opacity' | t }}</span>
          <input type="range" min="10" max="90" step="5" [value]="ai.opacity() * 100" (input)="setOpacity($event)" [attr.aria-label]="'ai.opacityAria' | t" />
          <span class="val">{{ ai.opacity() * 100 | number: '1.0-0' }}%</span>
        </div>
        <div class="row">
          <span class="lbl">{{ 'ai.style' | t }}</span>
          <div class="seg" role="group" [attr.aria-label]="'ai.styleAria' | t">
            <button type="button" [class.on]="ai.fill() && !ai.outline()" (click)="style(true, false)">{{ 'ai.fill' | t }}</button>
            <button type="button" [class.on]="ai.fill() && ai.outline()" (click)="style(true, true)">{{ 'ai.both' | t }}</button>
            <button type="button" [class.on]="!ai.fill() && ai.outline()" (click)="style(false, true)">{{ 'ai.outline' | t }}</button>
          </div>
        </div>
      </section>
      @if (note()) { <div class="note">{{ note() }}</div> }
    } @else if (ai.loading()) {
      <div class="empty">{{ 'ai.reading' | t }}</div>
    } @else {
      <div class="empty">{{ 'ai.none' | t }}</div>
    }

    <footer>
      <pp-icon name="warning" />
      <span>{{ 'ai.disclaimer' | t }}</span>
    </footer>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; width: 262px; flex: none; background: #3a3b3e; border-left: 1px solid #000; min-height: 0; overflow: hidden; }
    header { display: flex; align-items: center; gap: 8px; padding: 6px 8px; background: linear-gradient(#55565b, #3c3d41); border-bottom: 1px solid #000; }
    .badge { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 6px; font-size: 16px; color: #fff; background: linear-gradient(135deg, #3d8fd8, #7a5cff); box-shadow: 0 0 0 1px rgba(255, 255, 255, .15) inset, 0 2px 8px rgba(61, 143, 216, .45); }
    .ht { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.2; }
    .ht strong { color: #fff; font-size: 12px; letter-spacing: .2px; }
    .sub { color: var(--pp-text-dim); font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .x { background: none; border: 0; color: #cfd0d4; font-size: 14px; padding: 2px; cursor: default; border-radius: 3px; }
    .x:hover { background: #6c6e74; color: #fff; }

    .master { display: flex; align-items: center; justify-content: space-between; padding: 8px 10px 6px; }
    .count { color: var(--pp-text-dim); font-size: 11px; }
    .sw { display: inline-flex; align-items: center; gap: 8px; color: var(--pp-text); cursor: default; }
    .sw input { position: absolute; opacity: 0; pointer-events: none; }
    .knob { position: relative; width: 30px; height: 16px; border-radius: 8px; background: #26272a; border: 1px solid #000; transition: background .15s; }
    .knob::after { content: ''; position: absolute; top: 1px; left: 1px; width: 12px; height: 12px; border-radius: 50%; background: #9a9ca2; transition: transform .15s, background .15s; }
    .sw.on .knob { background: var(--pp-accent); border-color: #78b6ea; }
    .sw.on .knob::after { transform: translateX(14px); background: #fff; }
    .sw input:focus-visible + .knob { outline: 1px solid var(--pp-accent-light); outline-offset: 2px; }

    .list { list-style: none; margin: 0; padding: 4px 8px; display: flex; flex-direction: column; gap: 6px; overflow-y: auto; flex: 1; min-height: 60px; }
    li { display: flex; align-items: center; gap: 6px; padding: 6px 6px 6px 8px; background: #4a4b50; border: 1px solid #1e1e20; border-left: 3px solid var(--c); border-radius: 3px; transition: opacity .15s, background .15s; }
    li:hover { background: #55575c; }
    li.off { opacity: .5; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--c); box-shadow: 0 0 8px var(--c); flex: none; }
    .meta { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
    .name { color: #fff; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .det { color: #c8c9cd; font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ib { display: grid; place-items: center; width: 24px; height: 24px; font-size: 14px; background: #5a5c61; border: 1px solid #1e1e20; border-radius: 3px; color: #e1e2e4; cursor: default; }
    .ib:hover:not(:disabled) { background: #6c6e74; }
    .ib.go { background: #3d78b0; border-color: #6aa4d6; color: #fff; }
    .ib.go:hover:not(:disabled) { background: #4a8bc9; }
    .ib:disabled { opacity: .4; }

    .ctl { padding: 8px 10px; border-top: 1px solid #28292b; display: flex; flex-direction: column; gap: 8px; }
    .row { display: flex; align-items: center; gap: 8px; }
    .lbl { width: 46px; color: var(--pp-text-dim); }
    .val { width: 34px; text-align: right; color: #e1e2e4; font-variant-numeric: tabular-nums; }
    input[type=range] { flex: 1; accent-color: var(--pp-accent); min-width: 0; }
    .seg { flex: 1; display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #000; border-radius: 3px; overflow: hidden; }
    .seg button { background: #4b4c51; border: 0; border-right: 1px solid #000; padding: 3px 0; color: #cfd0d4; cursor: default; }
    .seg button:last-child { border-right: 0; }
    .seg button:hover { background: #5d5f65; }
    .seg button.on { background: var(--pp-accent); color: #fff; }
    .note { margin: 0 10px 8px; padding: 5px 8px; background: #2f3a46; border: 1px solid #3d5a78; border-radius: 3px; color: #b9d6f2; font-size: 11px; line-height: 1.35; }
    .empty { padding: 18px 12px; color: var(--pp-text-dim); text-align: center; }
    footer { display: flex; align-items: flex-start; gap: 6px; padding: 7px 10px; border-top: 1px solid #000; background: #2f3033; color: #e8c27a; font-size: 10.5px; line-height: 1.35; }
    footer pp-icon { font-size: 13px; flex: none; margin-top: 1px; }
  `],
})
export class AiPanelComponent {
  readonly ai = inject(AiFindings);
  private readonly i18n = inject(I18nService);

  subtitle(f: ExamFindings): string {
    return f.segments.length ? f.segments[0].algorithm || f.title : f.title;
  }

  detail(s: AiSegmentView): string {
    const parts: string[] = [];
    if (s.sopUids.length) parts.push(this.i18n.t(s.sopUids.length === 1 ? 'ai.sliceOne' : 'ai.sliceMany', { n: s.sopUids.length }));
    if (s.volumeMm3 > 0) parts.push(s.volumeMm3 >= 1000 ? `${(s.volumeMm3 / 1000).toFixed(1)} mL` : `${Math.round(s.volumeMm3)} mm³`);
    if (s.origin) parts.push(s.origin.toLowerCase());
    return parts.join(' · ');
  }

  readonly note = (): string => (this.ai.failed() ? this.ai.status() : '');

  setOpacity(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) this.ai.opacity.set(Math.min(0.9, Math.max(0.1, v / 100)));
  }

  style(fill: boolean, outline: boolean): void {
    this.ai.fill.set(fill);
    this.ai.outline.set(outline);
  }

  locate(s: AiSegmentView): void {
    this.ai.jumpTo(s);
  }
}
