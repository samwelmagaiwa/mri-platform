import { Injectable, inject, signal } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { StudyService } from '@mri/core/services/study.service';
import type { ViewerMode } from '@desktop/desktop-api';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { UpdateService } from '../core/update.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { PrefsService } from '../core/prefs.service';
import { Macro, MacroStep, OverlayPrefs } from '../core/prefs.model';
import { loadCdPatients } from '../core/cd-source';
import { MessageService } from '../ui/messages.service';
import { I18nError, I18nService } from '../core/i18n/i18n.service';
import { PreferencesDialogComponent } from '../ui/preferences-dialog.component';
import { SendScpDialogComponent } from '../worklist/exam-dialogs.component';
import { ExamLoader } from './exam-loader.service';
import { ReadingSession } from './reading-session.service';
import { ViewExam, ViewSeries } from './exam.model';
import { chooseOpening } from './hanging-protocol';
import { LayoutSpec, SINGLE, clampLayout, compareLayout, fitGrid, slotCount } from './layout';
import { Slot, ViewerEngine } from './viewer-engine';
import { TOOL_BY_ID, drawsAnnotation } from './tools';
import { baseFor, overlayCandidates } from './mpr/fusion';
import { checkMpr } from './mpr/mpr-eligibility';
import { isMprLayout } from './mpr/mpr-layout';
import { PrintDialogComponent } from './print-dialog.component';
import {
  DicomHeaderDialogComponent, HangingEditorDialogComponent, MacroDialogComponent, PresetEditorDialogComponent,
  RealSizeDialogComponent, ToolbarConfigDialogComponent, ProfileDialogComponent, ProfileData,
} from './viewer-dialogs.component';
import { DicomServersDialogComponent } from '../dicom-servers/dicom-servers-dialog.component';

/** Commands that must not be recorded into a macro (they open dialogs, windows or the recorder itself). */
const NOT_RECORDABLE = new Set([
  'macro.record', 'macro.stop', 'macro.edit', 'macro.run', 'exam.close', 'exam.worklist', 'file.save-reading', 'file.logoff', 'file.exit', 'file.close',
  'edit.wl', 'edit.lut', 'edit.hanging', 'opt.prefs', 'opt.servers', 'opt.toolbar', 'opt.conference', 'opt.about', 'opt.update', 'view.header', 'view.realsize-setup', 'mpr.layout',
]);

const MAX_MACRO_STEPS = 200;
const MIN_PRIOR_DAYS = 0;

/** The command set behind every viewer menu item, toolbox button, keyboard shortcut and macro step. */
@Injectable()
export class ViewerCommands {
  private readonly engine = inject(ViewerEngine);
  private readonly prefs = inject(PrefsService);
  private readonly bridge = inject(DesktopBridge);
  readonly updates = inject(UpdateService);
  private readonly auth = inject(PpAuthService);
  private readonly messages = inject(MessageService);
  private readonly i18n = inject(I18nService);
  private readonly dialog = inject(Dialog);
  private readonly loader = inject(ExamLoader);
  private readonly studies = inject(StudyService);
  private readonly router = inject(Router);
  private readonly reading = inject(ReadingSession);

  readonly canManageServers = () => this.auth.hasRole('ADMIN');
  readonly isDesktop = () => this.bridge.isDesktop;
  readonly loading = signal(false);
  readonly error = signal('');
  readonly fullscreen = signal(false);
  readonly hangingRow = signal(0);
  /** Toggles that exist only for this window (not remembered). */
  readonly floatingList = signal(false);
  /** The series shown reformatted (MPR / 3D) over the stage, or null. */
  readonly mprSeries = signal<ViewSeries | null>(null);
  /** Functional series (PET) that can be fused onto `mprSeries`, the one of the active tile first; and whether to fuse at once. */
  readonly mprOverlays = signal<ViewSeries[]>([]);
  readonly mprFuse = signal(false);
  /** Description of the exam being reformatted: tells the planes which body part's windows to offer first. */
  readonly mprStudy = signal('');
  /** The reformatted views while they are open; set by the viewer window, which owns their element. */
  mprView: () => { handleCommand(cmd: string, arg?: string | number | boolean): boolean } | undefined = () => undefined;
  private conferenceFolder: string | null = null;

  // ── Opening exams ─────────────────────────────────────────────────────────
  showProfile(p: ProfileData): void {
    this.dialog.open(ProfileDialogComponent, { data: p, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' });
  }

  async openStudies(ids: string[], mode: ViewerMode = 'normal'): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const exams: ViewExam[] = [];
      for (const id of ids.slice(0, 4)) exams.push(await this.loader.loadStudy(id));
      if (exams.length === 1 && (mode === 'compare' || mode === 'new-old')) {
        const prior = await this.findPrior(exams[0]);
        if (prior) exams.push(await this.loader.loadStudy(prior));
        else void this.messages.alert(this.i18n.t('vc.noPrior'));
      }
      // Annotations live in Cornerstone's own store: anything left over would be shown, and later saved, twice.
      this.engine.clearAnnotations();
      this.engine.setExams(exams, 0);
      await this.reading.restore(exams); // the user's saved annotations and key images (a failure never blocks reading)
      this.arrange(mode);
    } catch (e) {
      this.error.set(e instanceof I18nError ? this.i18n.t(e.key, e.params) : e instanceof Error && e.message ? e.message : this.i18n.t('vc.openFail'));
    } finally {
      this.loading.set(false);
    }
  }

  /** Reformats the series of the active tile, after checking that it can be and that the memory it needs is acceptable. */
  /** Builds the reformatted views again from nothing, after the graphics card dropped them. */
  reopenMpr(): void {
    const series = this.mprSeries();
    if (!series) return;
    this.mprSeries.set(null);
    setTimeout(() => this.mprSeries.set(series));
  }

  private async openMpr(): Promise<void> {
    const active = this.engine.slots()[this.engine.activeSlot()]?.series ?? null;
    const { series, overlays, fuse } = this.fusionPlan(active);
    const check = checkMpr(series, this.i18n.t);
    if (!check.ok || !series) { await this.messages.alert(check.message, 'MPR / 3D'); return; }
    if (check.sizeMb > 600 && !(await this.messages.confirm(this.i18n.t('vc.mprMemory', { mb: check.sizeMb }), 'MPR / 3D', this.i18n.t('common.continue')))) return;
    if (check.message) this.engine.message.set(check.message);
    this.mprOverlays.set(overlays);
    this.mprFuse.set(fuse);
    this.mprStudy.set(this.engine.exams().find((e) => e.key === series.examKey)?.description ?? '');
    this.mprSeries.set(series);
  }

  /**
   * What to reformat for the active tile. A PET tile is reformatted as its CT with the PET fused on top, and a CT / MR
   * tile gets the PET of its exam on offer; both only when the series share a frame of reference. A PET with no usable
   * CT is reformatted on its own.
   */
  private fusionPlan(active: ViewSeries | null): { series: ViewSeries | null; overlays: ViewSeries[]; fuse: boolean } {
    if (!active) return { series: null, overlays: [], fuse: false };
    const all = this.engine.exams().find((e) => e.key === active.examKey)?.series ?? [];
    const base = baseFor(active, all);
    if (base && checkMpr(base).ok) {
      return { series: base, overlays: [active, ...overlayCandidates(base, all).filter((s) => s.key !== active.key)], fuse: true };
    }
    return { series: active, overlays: overlayCandidates(active, all), fuse: false };
  }

  async openLocal(handleId: string, studyUids: string[]): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const { patients } = await loadCdPatients(this.bridge, handleId);
      const exams: ViewExam[] = [];
      for (const p of patients) for (const s of p.studies) if (studyUids.includes(s.uid)) exams.push(this.loader.loadLocalStudy(handleId, p, s));
      if (!exams.length) throw new I18nError('vc.notOnDisc');
      this.engine.clearAnnotations();
      this.engine.setExams(exams, 0);
      this.arrange('normal');
    } catch (e) {
      this.error.set(e instanceof I18nError ? this.i18n.t(e.key, e.params) : this.i18n.t('vc.discFail'));
    } finally {
      this.loading.set(false);
    }
  }

  private async findPrior(exam: ViewExam): Promise<string | null> {
    if (!exam.patientId || !exam.studyId) return null;
    const page = await firstValueFrom(this.studies.getWorklist({ patientId: exam.patientId, size: 50 }));
    const others = page.content.filter((s) => s.id !== exam.studyId && s.studyInstanceUid !== exam.studyUid);
    const older = others.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    return older[MIN_PRIOR_DAYS]?.id ?? null;
  }

  /** First layout of a freshly opened exam set. */
  private arrange(mode: ViewerMode): void {
    const exams = this.engine.exams();
    if (!exams.length) return;
    if (mode === 'key-image') {
      const ks = this.engine.keyImageSeries(exams[0]);
      if (ks) { this.engine.setCustom(SINGLE, [{ series: ks, first: 0 }]); return; }
      void this.messages.alert(this.i18n.t('vc.noKeyImages'));
    }
    if (exams.length > 1) {
      // New | Old: the newest exam first (left), the earlier one to its right.
      const ordered = [...exams].sort((a, b) => (mode === 'new-old' ? b.studyDate.localeCompare(a.studyDate) : 0));
      if (mode === 'new-old') this.engine.setExams(ordered, 0);
      this.compare(1);
      return;
    }
    this.applyOpening(exams[0]);
  }

  /** Opens an exam the way the OHIF web viewer would (modality and body part), else in the user's hanging preset. */
  applyOpening(exam: ViewExam): void {
    this.hangingRow.set(0);
    const opening = chooseOpening(exam);
    if (!opening) { this.engine.setLayout(fitGrid(this.engine.hangingFor(exam), exam.series.filter((s) => s.images.length > 0).length)); return; }
    this.engine.setCustom(opening.layout, opening.slots);
    if (opening.lungWindow) this.applyLungWindow();
    if (opening.fusion) this.engine.message.set(this.i18n.t('vc.fusionAvailable'));
  }

  private applyLungWindow(): void {
    const lung = this.prefs.prefs().wl.find((p) => /lung/i.test(p.name));
    if (!lung) return;
    setTimeout(() => void this.engine.whenMounted().then(() => this.engine.setWindow(lung.center, lung.width, 'slot')), 50);
  }

  // ── Layout helpers ────────────────────────────────────────────────────────
  /** One column per exam, `perExam` series rows each (Compare Exam). */
  compare(perExam: number, reverse = false): void {
    let exams = this.engine.exams();
    if (exams.length < 2) { void this.messages.alert(this.i18n.t('vc.needTwo')); return; }
    if (reverse) exams = [...exams].sort((a, b) => a.studyDate.localeCompare(b.studyDate));
    const cols = Math.min(4, exams.length);
    const rows = Math.max(1, Math.min(3, perExam));
    const slots: Slot[] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) slots.push({ series: exams[c].series[r] ?? null, first: 0 });
    this.engine.setCustom({ ...compareLayout(cols, rows), seriesRows: rows, seriesCols: cols }, slots);
  }

  private allSeries(twin = false): void {
    const exams = this.engine.exams();
    const list: ViewSeries[] = twin && exams.length > 1 ? [...exams[0].series, ...exams[1].series] : this.engine.seriesOfActiveExam();
    if (!list.length) return;
    const cols = Math.ceil(Math.sqrt(list.length));
    const rows = Math.ceil(list.length / cols);
    this.engine.setCustom({ seriesRows: rows, seriesCols: cols, imageRows: 1, imageCols: 1 }, list.map((series) => ({ series, first: 0 })));
  }

  /** Lung and mediastinum windows of the same series side by side. */
  private chestCt(): void {
    const s = this.engine.slots()[this.engine.activeSlot()]?.series ?? this.engine.seriesOfActiveExam()[0];
    if (!s) return;
    this.engine.setCustom({ seriesRows: 1, seriesCols: 2, imageRows: 1, imageCols: 1 }, [{ series: s, first: 0 }, { series: s, first: 0 }]);
    const wl = this.prefs.prefs().wl;
    const lung = wl.find((p) => /lung/i.test(p.name));
    const med = wl.find((p) => /mediastin/i.test(p.name));
    setTimeout(() => {
      const keep = this.engine.activeTile();
      if (lung) { this.engine.activeTile.set('v0_0'); this.engine.setWindow(lung.center, lung.width); }
      if (med) { this.engine.activeTile.set('v1_0'); this.engine.setWindow(med.center, med.width); }
      this.engine.activeTile.set(keep);
    }, 400);
  }

  private cycleHanging(delta: number): void {
    const exam = this.engine.activeExam();
    if (!exam) return;
    const preset = this.prefs.prefs().hanging.find((h) => h.modality === exam.modality) ?? this.prefs.prefs().hanging.find((h) => h.modality === '*');
    if (!preset?.rows.length) return;
    const n = preset.rows.length;
    const next = (this.hangingRow() + delta + n) % n;
    this.hangingRow.set(next);
    this.engine.setLayout(clampLayout(preset.rows[next]));
  }

  private switchExam(delta: number): void {
    const n = this.engine.exams().length;
    if (n < 2) return;
    this.engine.examIndex.set((this.engine.examIndex() + delta + n) % n);
    const exam = this.engine.activeExam();
    if (exam) this.applyOpening(exam);
  }

  // ── Toggles ───────────────────────────────────────────────────────────────
  /** Hides both side panels (tools and exam list) so the images can use the room, or brings both back. */
  togglePanels(): void {
    const o = this.prefs.prefs().overlay;
    const show = !(o.toolbar || o.examListBar);
    this.prefs.patch({ overlay: { ...o, toolbar: show, examListBar: show } });
  }

  toggleOverlay(key: keyof OverlayPrefs): void {
    const o = this.prefs.prefs().overlay;
    this.prefs.patch({ overlay: { ...o, [key]: !o[key] } });
  }

  // ── Dispatcher ────────────────────────────────────────────────────────────
  async exec(cmd: string, arg?: string | number | boolean): Promise<void> {
    if (!NOT_RECORDABLE.has(cmd)) this.engine.record(cmd, arg);
    // With the reformatted views open, window, invert and reset are meant for them, not for the stacks underneath.
    if (this.mprSeries() && this.mprView()?.handleCommand(cmd, arg)) return;
    const e = this.engine;
    const p = this.prefs.prefs();
    switch (cmd) {
      // Tools
      case 'tool':
        // Choosing a drawing tool brings hidden measurements back: otherwise the new one could not be seen.
        if (drawsAnnotation(String(arg)) && p.overlay?.annotations === false) this.toggleOverlay('annotations');
        e.selectTool(String(arg));
        break;
      case 'auto-wl': e.autoWl(); break;
      case 'wl.reset': e.resetWl(); break;
      case 'invert': e.toggleInvert(); break;
      case 'flip-h': e.flip('h'); break;
      case 'flip-v': e.flip('v'); break;
      case 'rotate-cw': e.rotateBy(90); break;
      case 'rotate-ccw': e.rotateBy(-90); break;
      case 'rotate': await this.arbitraryRotate(); break;
      case 'reset': e.resetView(); break;
      case 'original': e.displayOriginal(); break;
      case 'real-size': this.toggleRealSize(); break;
      case 'key-image': e.toggleKeyImage(); break;
      case 'scout': e.scout.update((v) => !v); e.applyToolModes(); break;
      case 'sync': e.syncMode.set(e.syncMode() === 'none' ? 'number' : 'none'); break;
      case 'sync.number': e.syncMode.set(e.syncMode() === 'number' ? 'none' : 'number'); break;
      case 'sync.position': e.syncMode.set(e.syncMode() === 'position' ? 'none' : 'position'); break;
      case 'pseudo-color': this.togglePseudoColor(); break;
      case 'wl.preset': { const w = p.wl.find((x) => x.id === arg); if (w) e.applyWlPreset(w); break; }
      case 'lut.preset': { const l = p.lut.find((x) => x.id === arg); if (l) e.applyLut(l); break; }
      case 'sharpen.preset': { const s = p.sharpen.find((x) => x.id === arg); if (s) e.setSharpen(s.amount); break; }
      case 'sharpen.off': e.setSharpen(0); break;
      case 'calibrate.apply': e.calibrate(Number(arg)); break;
      // Layout
      case 'layout': e.setLayout(this.parseLayout(String(arg))); this.hangingRow.set(0); break;
      case 'layout.all': this.allSeries(false); break;
      case 'layout.twin': this.allSeries(true); break;
      case 'layout.compare': this.compare(Number(arg) || 1, false); break;
      case 'layout.compare-old': this.compare(Number(arg) || 1, true); break;
      case 'layout.chest': this.chestCt(); break;
      case 'layout.stack': e.setLayout({ ...e.layout(), imageRows: 1, imageCols: 1 }, 0, true); break;
      case 'layout.tile': e.setLayout({ ...e.layout(), imageRows: 3, imageCols: 3 }, 0, true); break;
      case 'hanging.next': this.cycleHanging(1); break;
      case 'hanging.prev': this.cycleHanging(-1); break;
      case 'maximize': e.toggleMaximize(String(arg ?? e.activeTile())); break;
      // Navigation
      case 'scroll': e.scrollSlot(e.activeSlot(), Number(arg)); break;
      case 'first': e.goTo(e.activeSlot(), 0); break;
      case 'last': e.goTo(e.activeSlot(), 1e9); break;
      case 'play': if (e.playing()) e.stopCine(); else e.startCine(); break;
      case 'exam.next': this.switchExam(1); break;
      case 'exam.prev': this.switchExam(-1); break;
      case 'refresh': await this.reloadExams(); break;
      // View toggles
      case 'view.overlay': this.toggleOverlay('dicomOverlay'); break;
      case 'view.annotations': this.toggleOverlay('annotations'); break;
      case 'view.ruler': this.toggleOverlay('ruler'); break;
      case 'view.zoomscale': this.toggleOverlay('zoomScale'); break;
      case 'view.keyimages': this.toggleOverlay('keyImages'); break;
      case 'view.caption': this.toggleOverlay('caption'); break;
      case 'view.examlist': this.toggleOverlay('examListBar'); break;
      case 'view.toolbar': this.toggleOverlay('toolbar'); break;
      case 'view.panels': this.togglePanels(); break;
      case 'view.status': this.toggleOverlay('statusBar'); break;
      case 'mpr.open': await this.openMpr(); break;
      case 'mpr.layout': if (isMprLayout(arg)) this.prefs.patch({ mprLayout: arg }); break;
      case 'mpr.close': this.mprSeries.set(null); this.mprOverlays.set([]); this.mprFuse.set(false); break;
      case 'view.floating': this.floatingList.update((v) => !v); break;
      case 'view.fullscreen': this.fullscreen.set(await this.bridge.setFullScreen(!this.fullscreen())); break;
      case 'view.resetwindow': await this.bridge.setFullScreen(false); this.fullscreen.set(false); break;
      case 'view.nextdisplay': await this.bridge.moveToNextDisplay(); break;
      case 'view.header': this.header(); break;
      case 'view.popup-key': this.popupKeyImages(); break;
      case 'view.realsize-setup': this.dialog.open(RealSizeDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      // Edit
      case 'edit.hide': e.hideCurrentImage(); break;
      case 'edit.undo': e.undoHidden(); break;
      case 'edit.copy': await this.copyImage(); break;
      // Del: remove the selected measurements, else hide the image as the Edit menu says. Removing all is its own menu item.
      case 'edit.delete-annotations': if (!e.deleteSelectedAnnotations()) e.hideCurrentImage(); break;
      case 'edit.clear-annotations': e.clearAnnotations(); break;
      case 'edit.select-all': e.selectAllAnnotations(true); break;
      case 'edit.deselect-all': e.selectAllAnnotations(false); break;
      case 'edit.wl': this.dialog.open(PresetEditorDialogComponent, { data: 'wl', hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'edit.lut': this.dialog.open(PresetEditorDialogComponent, { data: 'lut', hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'edit.sharpen': this.dialog.open(PresetEditorDialogComponent, { data: 'sharpen', hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'edit.hanging': this.dialog.open(HangingEditorDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'tool.rearrange': e.rearrange(String(arg) as 'instance' | 'position' | 'reverse'); break;
      // File
      case 'file.save-image': await this.saveImage(); break;
      case 'file.export-exam': await this.exportExam(); break;
      case 'file.send-scp': this.sendScp(); break;
      case 'file.print': this.print(); break;
      case 'file.save-reading': await this.reading.save(); break;
      case 'file.close':
      case 'exam.close': if (await this.reading.confirmClose()) await this.bridge.closeWindow(); break;
      case 'exam.worklist': await this.bridge.openWorklist(); break;
      case 'file.logoff': if (await this.messages.confirm(this.i18n.t('msg.signOutQ'), this.i18n.t('msg.logOff'), this.i18n.t('msg.signOut')) && (await this.reading.confirmClose())) this.auth.logout(); break;
      case 'file.exit': if (await this.messages.confirm(this.i18n.t('msg.exitQ'), this.i18n.t('msg.exit'), this.i18n.t('msg.exit'))) await this.bridge.quit(); break;
      // Options & macros
      case 'opt.prefs': this.dialog.open(PreferencesDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'opt.servers': if (this.canManageServers()) this.dialog.open(DicomServersDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'opt.toolbar': this.dialog.open(ToolbarConfigDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'opt.conference': await this.chooseConference(); break;
      case 'opt.update': await this.updates.checkNow(); break;
      case 'opt.about': await this.messages.alert(this.i18n.t('vc.aboutBody', { version: this.bridge.info()?.version ?? '', server: this.bridge.info()?.serverUrl ?? '' }), this.i18n.t('common.about')); break;
      case 'macro.edit': this.openMacros(); break;
      case 'macro.record': this.startMacro(); break;
      case 'macro.stop': await this.stopMacro(); break;
      case 'macro.run': { const m = p.macros.find((x) => x.id === arg); if (m) void this.runMacro(m); break; }
      default: break;
    }
  }

  // ── Individual commands ───────────────────────────────────────────────────
  private parseLayout(spec: string): LayoutSpec {
    const [s, i] = spec.split('/');
    const [sr, sc] = s.split('x').map(Number);
    const [ir, ic] = (i ?? '1x1').split('x').map(Number);
    return clampLayout({ seriesRows: sr, seriesCols: sc, imageRows: ir, imageCols: ic });
  }

  private async arbitraryRotate(): Promise<void> {
    const v = await this.messages.prompt(this.i18n.t('vc.rotatePrompt'), this.i18n.t('m.rotateArb').replace(/\.\.\.$/, ''), '15');
    if (v === null) return;
    const deg = Number(v);
    if (!Number.isFinite(deg) || Math.abs(deg) > 360) { await this.messages.alert(this.i18n.t('vc.rotateRange')); return; }
    this.engine.rotateBy(deg);
  }

  private toggleRealSize(): void {
    if (!this.engine.realSize() && !this.prefs.prefs().realSizePitchMm) {
      void this.messages.alert(this.i18n.t('vc.realSizeFirst')).then(() => void this.exec('view.realsize-setup'));
      return;
    }
    if (!this.engine.realSize() && !this.engine.sizeKnown()) { void this.messages.alert(this.i18n.t('vc.realSizeNoSpacing')); return; }
    this.engine.setRealSize(!this.engine.realSize());
  }

  private pseudo = false;
  private togglePseudoColor(): void {
    this.pseudo = !this.pseudo;
    const lut = this.prefs.prefs().lut.find((l) => (this.pseudo ? l.colormap !== 'gray' : l.colormap === 'gray' && !l.invert));
    if (lut) this.engine.applyLut(lut);
  }

  private async reloadExams(): Promise<void> {
    const ids = this.engine.exams().map((x) => x.studyId).filter((x): x is string => !!x);
    if (ids.length && (await this.reading.confirmClose())) await this.openStudies(ids, 'normal');
  }

  private header(): void {
    const slot = this.engine.slots()[this.engine.activeSlot()];
    const tile = this.engine.tiles().find((t) => t.id === this.engine.activeTile());
    const img = slot?.series && tile ? this.engine.visibleImages(slot.series)[slot.first + tile.index] : null;
    this.dialog.open(DicomHeaderDialogComponent, { data: img ?? null, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' });
  }

  private popupKeyImages(): void {
    const exam = this.engine.activeExam();
    const ks = exam ? this.engine.keyImageSeries(exam) : null;
    if (!ks) { void this.messages.alert(this.i18n.t('vc.noKeyShort')); return; }
    this.engine.setCustom(SINGLE, [{ series: ks, first: 0 }]);
  }

  /** Print preview of the stage (the tiles are drawn onto a sheet; WebGL canvases do not print as a page). */
  private print(): void {
    const stage = document.querySelector<HTMLElement>('main.stage');
    if (!stage) return;
    this.dialog.open(PrintDialogComponent, { data: { stage }, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' });
  }

  private async copyImage(): Promise<void> {
    const c = this.engine.activeCanvas();
    if (!c) return;
    try {
      await this.bridge.clipboardWriteImage(c.toDataURL('image/png'));
    } catch {
      // A browser only lends its clipboard to an https page, so on a plain http one the reason is known.
      await this.messages.alert(this.i18n.t(this.bridge.isDesktop || window.isSecureContext ? 'vc.copyFail' : 'vc.copyNeedsSecure'));
    }
  }

  private async saveImage(): Promise<void> {
    const blob = await this.engine.activePng();
    if (!blob) return;
    const exam = this.engine.activeExam();
    const name = `${(exam?.patientId ?? 'image').replace(/[^\w.-]/g, '_')}-${Date.now()}.png`;
    await this.bridge.saveFile(name, blob, [{ name: 'PNG image', extensions: ['png'] }]);
  }

  private async exportExam(): Promise<void> {
    const exam = this.engine.activeExam();
    if (!exam?.studyId) { await this.messages.alert(this.i18n.t('vc.exportOnlyServer')); return; }
    try {
      const ticket = await firstValueFrom(this.studies.studyDownloadTicket(exam.studyId, 'DICOMDIR'));
      const url = new URL(ticket.url, location.origin);
      await this.bridge.downloadApiFile(url.pathname + url.search, `${exam.patientId.replace(/[^\w.-]/g, '_') || 'exam'}-${exam.studyId.slice(0, 8)}.zip`);
    } catch {
      await this.messages.alert(this.i18n.t('vc.exportFail'));
    }
  }

  private sendScp(): void {
    const exam = this.engine.activeExam();
    if (!exam?.studyId) { void this.messages.alert(this.i18n.t('vc.sendOnlyServer')); return; }
    this.dialog.open(SendScpDialogComponent, {
      data: { exam: { id: exam.studyId, patientId: exam.patientId, patientName: exam.patientName, description: exam.description }, serverUrl: this.bridge.info()?.serverUrl },
      hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop',
    });
  }

  private async chooseConference(): Promise<void> {
    const picked = await this.bridge.pickFolder('conference');
    if (picked) { this.conferenceFolder = picked.handleId; await this.messages.alert(this.i18n.t('vc.conference', { name: picked.name })); }
  }

  get conference(): string | null { return this.conferenceFolder; }

  // ── Macros ────────────────────────────────────────────────────────────────
  private startMacro(): void {
    this.engine.startRecording();
  }

  private async stopMacro(): Promise<void> {
    const steps = this.engine.stopRecording().slice(0, MAX_MACRO_STEPS);
    if (!steps.length) { await this.messages.alert(this.i18n.t('vc.nothingRecorded')); return; }
    const name = await this.messages.prompt(this.i18n.t('vc.macroNamePrompt'), this.i18n.t('mc.recordTitle'), this.i18n.t('vc.macroDefault', { n: this.prefs.prefs().macros.length + 1 }));
    if (name === null || !name.trim()) return;
    const macro: Macro = { id: `m-${Math.random().toString(36).slice(2, 10)}`, name: name.trim().slice(0, 40), steps };
    this.prefs.patch({ macros: [...this.prefs.prefs().macros, macro] });
  }

  private openMacros(): void {
    this.dialog.open(MacroDialogComponent, {
      data: { recording: this.engine.recording(), startRecording: () => this.startMacro(), stopRecording: () => this.engine.stopRecording(), run: (m: Macro) => void this.runMacro(m) },
      hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop',
    });
  }

  /** Replays recorded steps one by one; only known commands run (a macro file cannot execute anything else). */
  async runMacro(m: Macro): Promise<void> {
    for (const step of m.steps.slice(0, MAX_MACRO_STEPS)) await this.runStep(step);
  }

  private async runStep(s: MacroStep): Promise<void> {
    if (typeof s.cmd !== 'string' || NOT_RECORDABLE.has(s.cmd)) return;
    if (s.cmd === 'tool' && !TOOL_BY_ID.has(String(s.arg))) return;
    await this.exec(s.cmd, s.arg);
    await new Promise((r) => setTimeout(r, 60));
  }

  get layoutSlots(): number { return slotCount(this.engine.layout()); }
}
