import { cache, getRenderingEngine, metaData } from '@cornerstonejs/core';
import {
  ChangeDetectionStrategy, Component, ElementRef, HostListener, isDevMode, OnDestroy, OnInit, computed, effect, inject, signal, untracked, viewChild, viewChildren,
} from '@angular/core';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Dialog } from '@angular/cdk/dialog';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { PrefsService } from '../core/prefs.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { MessageService } from '../ui/messages.service';
import { IconComponent } from '../ui/icon.component';
import { MenubarComponent } from '../ui/menubar.component';
import { TitlebarComponent } from '../ui/titlebar.component';
import { SplitterComponent } from '../ui/splitter.component';
import { EXAM_LIST_DEFAULT, EXAM_LIST_LIMITS, clampTo, sanitizeExamListWidth } from '../worklist/split-layout';
import { formatDicomDate, formatDicomTime } from '../core/dicom-json';
import { ageLabel } from '../core/dicom-json';
import { ExamLoader } from './exam-loader.service';
import { ViewExam, ViewSeries } from './exam.model';
import { layoutLabel } from './layout';
import { TOOL_BY_ID, ToolDef, toolLabel } from './tools';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import { ReadingSession } from './reading-session.service';
import { Tile, TileInfo, ViewerEngine } from './viewer-engine';
import { ViewerCommands } from './viewer-commands';
import { AiFindings } from './ai/ai-findings.service';
import { AiPanelComponent } from './ai/ai-panel.component';
import { MprComponent } from './mpr/mpr.component';
import { buildMenus } from './viewer-menus';
import type { ViewerMode } from '@desktop/desktop-api';

const RULER_STEPS_MM = [1, 2, 5, 10, 20, 50, 100, 200, 500];

@Component({
    selector: 'pp-viewer',
    imports: [IconComponent, AiPanelComponent, MprComponent, MenubarComponent, SplitterComponent, TitlebarComponent, DragDropModule, DecimalPipe, NgTemplateOutlet, TPipe],
    providers: [ViewerEngine, ViewerCommands, ExamLoader, ReadingSession, AiFindings],
    changeDetection: ChangeDetectionStrategy.Eager,
    templateUrl: './viewer.component.html',
    styleUrl: './viewer.component.scss'
})
export class ViewerComponent implements OnInit, OnDestroy {
  readonly engine = inject(ViewerEngine);
  readonly cmd = inject(ViewerCommands);
  readonly reading = inject(ReadingSession);
  readonly ai = inject(AiFindings);
  readonly i18n = inject(I18nService);
  private readonly prefsSvc = inject(PrefsService);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(PpAuthService);
  private readonly bridge = inject(DesktopBridge);
  private readonly messages = inject(MessageService);
  private readonly dialog = inject(Dialog);

  readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  private readonly mpr = viewChild(MprComponent);
  private readonly tileEls = viewChildren<ElementRef<HTMLElement>>('tile');

  readonly prefs = computed(() => this.prefsSvc.prefs());
  /** Whether either side panel (tools, exam list) is showing: what the edge handle hides or restores. */
  readonly panelsShown = computed(() => this.prefs().overlay.toolbar || this.prefs().overlay.examListBar);

  /** Width of the exam-list panel: the stored one, or the one being dragged right now (saved when the drag ends). */
  private readonly liveExamWidth = signal<number | null>(null);
  readonly examWidth = computed(() => this.liveExamWidth() ?? sanitizeExamListWidth(this.prefs().viewerExamWidth));
  private examBase = EXAM_LIST_DEFAULT;

  beginExamSplit(): void { this.examBase = this.examWidth(); this.liveExamWidth.set(this.examBase); }
  moveExamSplit(delta: number): void { if (this.liveExamWidth() !== null) this.liveExamWidth.set(clampTo(this.examBase + delta, EXAM_LIST_LIMITS)); }
  endExamSplit(): void {
    const width = this.liveExamWidth();
    if (width !== null) this.prefsSvc.patch({ viewerExamWidth: width });
    this.liveExamWidth.set(null);
  }
  nudgeExamSplit(delta: number): void { this.prefsSvc.patch({ viewerExamWidth: clampTo(this.examWidth() + delta, EXAM_LIST_LIMITS) }); }
  resetExamSplit(): void { this.prefsSvc.patch({ viewerExamWidth: EXAM_LIST_DEFAULT }); }
  /** Rebuilt when the language changes, so the menu bar titles follow it (the drop-downs are built on open). */
  readonly menus = computed(() => buildMenus(this.cmd, this.engine, this.prefsSvc, this.i18n.t));
  readonly toolbox = computed<ToolDef[]>(() => this.prefs().toolbar.map((id) => TOOL_BY_ID.get(id)).filter((t): t is ToolDef => !!t));
  readonly layoutText = computed(() => layoutLabel(this.engine.layout(), this.i18n.t));
  readonly activeToolLabel = computed(() => (TOOL_BY_ID.has(this.engine.tool()) ? toolLabel(this.i18n.t, this.engine.tool()) : ''));
  /** Text of a tool in the current language (toolbox tooltips and labels). */
  readonly label = (t: ToolDef): string => toolLabel(this.i18n.t, t.id);
  readonly slotRows = computed(() => `repeat(${this.engine.layout().seriesRows}, minmax(0, 1fr))`);
  readonly slotCols = computed(() => `repeat(${this.engine.layout().seriesCols}, minmax(0, 1fr))`);
  readonly tileRows = computed(() => `repeat(${this.engine.layout().imageRows}, minmax(0, 1fr))`);
  readonly tileCols = computed(() => `repeat(${this.engine.layout().imageCols}, minmax(0, 1fr))`);
  readonly title = computed(() => {
    const ex = this.engine.activeExam();
    const who = this.auth.user()?.username ?? '';
    return `${this.i18n.t('vw.title', { version: this.bridge.info()?.version ?? '', user: who })}${ex ? ` – ${ex.patientName} ${ex.patientId}` : ''} ${this.layoutText()}`;
  });
  readonly activeInfo = computed<TileInfo | null>(() => this.engine.info()[this.engine.activeTile()] ?? null);
  readonly pixelHint = computed(() => {
    const key = TOOL_BY_ID.get(this.engine.tool())?.hintKey;
    return key ? this.i18n.t(key) : '';
  });
  /** The status bar's W/L scope and sync mode in words. */
  readonly scopeText = computed(() => this.i18n.t(this.engine.wlScope() === 'series' ? 'vw.scopeSeries' : 'vw.scopeAll'));
  readonly syncText = computed(() => this.i18n.t(this.engine.syncMode() === 'position' ? 'vw.syncPosition' : 'vw.syncNumber'));

  constructor() {
    this.cmd.mprView = () => this.mpr();
    // Tile elements are (re)created when the layout changes: hand them to Cornerstone.
    effect(() => {
      const els = this.tileEls();
      if (!this.engine.ready()) return;
      const map = new Map<string, HTMLElement>();
      for (const e of els) map.set(e.nativeElement.dataset['id'] as string, e.nativeElement);
      void this.engine.mount(map);
    });
    // The AI findings stored with the open exams (a failure never blocks reading).
    effect(() => {
      const exams = this.engine.exams();
      untracked(() => void this.ai.load(exams));
    });
  }

  async ngOnInit(): Promise<void> {
    this.engine.ui = {
      prompt: (text, title, value) => this.messages.prompt(text, title, value ?? ''),
      alert: (text, title) => this.messages.alert(text, title),
      profile: (p) => this.cmd.showProfile(p),
    };
    await this.engine.init(this.stage().nativeElement);
    if (isDevMode()) (window as unknown as { __pp?: unknown }).__pp = { engine: this.engine, cmd: this.cmd, cache, metaData, getRenderingEngine };
    const q = this.route.snapshot.queryParamMap;
    const mode = (q.get('mode') ?? 'normal') as ViewerMode;
    const handle = q.get('h');
    const studies = (q.get('studies') ?? '').split(',').filter(Boolean);
    if (handle) await this.cmd.openLocal(handle, (q.get('u') ?? '').split(',').filter(Boolean));
    else await this.cmd.openStudies(studies, mode);
  }

  /** Asked by the route guard: in the browser F2, Back and the worklist all leave this component. */
  mayLeave(): Promise<boolean> {
    return this.reading.confirmClose();
  }

  ngOnDestroy(): void {
    this.engine.destroy();
  }

  tilesOf(slot: number): Tile[] {
    return this.engine.tiles().filter((t) => t.slot === slot);
  }

  info(id: string): TileInfo | null {
    return this.engine.info()[id] ?? null;
  }

  isShown(series: ViewSeries): boolean {
    return this.engine.slots().some((s) => s.series?.key === series.key);
  }

  showSeries(series: ViewSeries, fill: boolean): void {
    if (fill) {
      const list = this.engine.seriesOfActiveExam();
      this.engine.setLayout(this.engine.layout(), Math.max(0, list.indexOf(series)));
    } else {
      this.engine.assignSeries(this.engine.activeSlot(), series);
    }
  }

  pickExam(i: number): void {
    this.engine.examIndex.set(i);
    this.cmd.applyOpening(this.engine.exams()[i]);
  }

  run(cmd: string, arg?: string | number | boolean): void {
    void this.cmd.exec(cmd, arg);
  }

  toolClick(t: ToolDef): void {
    if (t.kind === 'mouse') this.run('tool', t.id);
    else this.run(t.id);
  }

  toolActive(t: ToolDef): boolean {
    switch (t.id) {
      case 'invert': return !!this.activeInfo()?.invert;
      case 'scout': return this.engine.scout();
      case 'real-size': return this.engine.realSize();
      case 'sync': return this.engine.syncMode() !== 'none';
      case 'pseudo-color': return !!this.activeInfo()?.colormap;
      default: return t.kind === 'mouse' && this.engine.tool() === t.id;
    }
  }

  // ── Overlay text ──────────────────────────────────────────────────────────
  patientLine(e: ViewExam): string {
    const age = e.birthDate && e.studyDate && /^\d{8}$/.test(e.studyDate)
      ? ageLabel(e.birthDate, new Date(`${e.studyDate.slice(0, 4)}-${e.studyDate.slice(4, 6)}-${e.studyDate.slice(6, 8)}`)) : '';
    return [e.sex, age].filter(Boolean).join(' / ');
  }
  date(e: ViewExam): string { return formatDicomDate(e.studyDate); }
  time(e: ViewExam): string { return formatDicomTime(e.studyTime); }

  ruler(inf: TileInfo): { px: number; label: string } | null {
    if (!inf.mmPer100px || inf.mmPer100px <= 0) return null;
    const mmPerPx = inf.mmPer100px / 100;
    let pick = RULER_STEPS_MM[0];
    for (const mm of RULER_STEPS_MM) { if (mm / mmPerPx <= 160) pick = mm; }
    return { px: Math.round(pick / mmPerPx), label: pick >= 10 ? `${pick / 10} cm` : `${pick} mm` };
  }

  /** Closing the window (title-bar X, Alt+F4) with unsaved reading data asks first; the desktop shell shows the question. */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(ev: BeforeUnloadEvent): void {
    if (!this.reading.atRisk()) return;
    ev.preventDefault();
    ev.returnValue = false as never;
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────
  @HostListener('window:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    if (document.querySelector('.cdk-dialog-container, .cdk-overlay-pane .frame')) return;
    const k = ev.key;
    const ctrl = ev.ctrlKey || ev.metaKey;
    const handled = (cmd: string, arg?: string | number | boolean) => { ev.preventDefault(); this.run(cmd, arg); };
    // While the reformatted views are open the stacks underneath must not react to the keyboard.
    if (this.cmd.mprSeries() && k !== 'Escape' && !(ctrl && k.toLowerCase() === 'm')) return;
    if (ctrl && k.toLowerCase() === 'd') return handled('view.overlay');
    if (ctrl && k.toLowerCase() === 'r') return handled('view.annotations');
    if (ctrl && k.toLowerCase() === 'm') return handled('mpr.open');
    if (ctrl && ev.shiftKey && k.toLowerCase() === 'b') return handled('view.panels');
    if (ctrl && k.toLowerCase() === 'b') return handled('view.toolbar');
    if (ctrl && k.toLowerCase() === 'f') return handled('view.fullscreen');
    if (ctrl && k.toLowerCase() === 'c') return handled('edit.copy');
    if (ctrl && k.toLowerCase() === 'z') return handled('edit.undo');
    if (ctrl && k.toLowerCase() === 's') return handled('file.save-reading');
    if (ctrl && k.toLowerCase() === 'a') return handled('edit.select-all');
    if (ctrl && k.toLowerCase() === 'p') return handled('file.print');
    if (ev.altKey && k.toLowerCase() === 'n') return handled('sync.number');
    if (ev.altKey && k.toLowerCase() === 'p') return handled('sync.position');
    if (ev.altKey && k.toLowerCase() === 's') return handled('sync');
    switch (k) {
      case 'F5': return handled('refresh');
      case 'F6': return handled('layout.compare', 1);
      case 'F7': return handled('layout.all');
      case 'F8': return handled('layout.compare', 2);
      case 'F9': return handled('layout.compare', 3);
      case 'F11': return handled('layout.chest');
      case 'F2': return handled('exam.worklist');
      case 'ArrowUp': case 'ArrowLeft': return handled('scroll', -1);
      case 'ArrowDown': case 'ArrowRight': return handled('scroll', 1);
      case 'PageDown': return handled('hanging.next');
      case 'PageUp': return handled('hanging.prev');
      case 'Home': return handled('first');
      case 'End': return handled('last');
      case 'Delete': return handled('edit.delete-annotations');
      case 'Escape': if (this.cmd.mprSeries()) return handled('mpr.close'); if (this.cmd.fullscreen()) return handled('view.fullscreen'); break;
      case 'i': case 'I': if (!ctrl) return handled('invert'); break;
      case ' ': return handled('play');
      default: break;
    }
    return undefined;
  }
}
