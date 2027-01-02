import { PrefsService } from '../core/prefs.service';
import type { TranslationKey } from '../core/i18n/en';
import type { Translate } from '../core/i18n/translate';
import { TopMenu } from '../ui/menubar.component';
import { MenuItem, SEP } from '../ui/menu.model';
import { ViewerCommands } from './viewer-commands';
import { ViewerEngine } from './viewer-engine';
import { toolLabel } from './tools';
import { MPR_LAYOUTS, mprLayout } from './mpr/mpr-layout';

/**
 * The menu bar of the reference viewer: File, Edit, View, Layout, Image Process, Annotation, Tool, presets, Macro, Option.
 * Labels are looked up with `t` each time a menu is built, so they follow the interface language.
 */
export function buildMenus(c: ViewerCommands, e: ViewerEngine, prefsSvc: PrefsService, t: Translate): TopMenu[] {
  const NOT_AVAILABLE: TranslationKey = 'hint.notAvailable';
  const run = (cmd: string, arg?: string | number | boolean) => () => void c.exec(cmd, arg);
  const item = (label: TranslationKey, cmd: string, arg?: string | number | boolean, extra: Partial<MenuItem> = {}): MenuItem => ({ label: t(label), run: run(cmd, arg), ...extra });
  const off = (label: TranslationKey, hint: TranslationKey = NOT_AVAILABLE): MenuItem => ({ label: t(label), disabled: true, hint: t(hint) });
  const tool = (id: string, shortcut?: string, label?: TranslationKey): MenuItem => ({
    label: label ? t(label) : toolLabel(t, id), shortcut, checked: e.tool() === id, run: run('tool', id),
  });
  const lay = (n: number, rows: number, cols: number, spec: string): MenuItem => ({ label: t('l.series', { n, rows, cols }), run: run('layout', spec) });
  const cur = () => prefsSvc.prefs();
  const o = () => cur().overlay;
  const exam = () => e.activeExam();
  const hasServerExam = () => !!exam()?.studyId;
  const twoExams = () => e.exams().length < 2;
  const preset = (i: number, name: string) => `[${String(i + 1).padStart(2, '0')}] ${name}`;

  const file = (): MenuItem[] => [
    item('f.openWorklist', 'exam.worklist'),
    item('f.save', 'file.save-image'),
    item('f.saveReading', 'file.save-reading', undefined, { shortcut: 'Ctrl+S', disabled: !hasServerExam() }),
    item('f.close', 'file.close'),
    SEP,
    item('f.prevExam', 'exam.prev', undefined, { disabled: twoExams() }),
    item('f.nextExam', 'exam.next', undefined, { disabled: twoExams() }),
    off('f.reserve', 'f.reserveHint'),
    item('f.closeAll', 'file.close'),
    SEP,
    { label: t('f.export'), disabled: !hasServerExam(), children: [item('f.exportImage', 'file.save-image'), item('f.exportExam', 'file.export-exam')] },
    off('f.import', 'hint.useCdr'),
    off('f.batchImport', 'hint.useCdr'),
    SEP,
    item('f.sendDicom', 'file.send-scp', undefined, { disabled: !hasServerExam() }),
    item('f.sendFolder', 'file.export-exam', undefined, { disabled: !hasServerExam() }),
    off('f.sendEmail', 'f.sendEmailHint'),
    off('f.sendEmr', 'f.sendEmrHint'),
    SEP,
    off('f.openDicom', 'hint.useCdr'),
    off('f.openNonDicom', 'f.openNonDicomHint'),
    SEP,
    off('f.twainSelect', 'f.twainHint'),
    off('f.twainAcquire', 'f.twainHint'),
    SEP,
    item('f.print', 'file.print', undefined, { shortcut: 'Ctrl+P' }),
    off('f.printSetup', 'f.printSetupHint'),
    SEP,
    item('f.logoff', 'file.logoff'),
    item('f.exit', 'file.exit'),
  ];

  const edit = (): MenuItem[] => [
    item('e.hide', 'edit.hide', undefined, { shortcut: 'Del' }),
    item('e.undoHidden', 'edit.undo', undefined, { shortcut: 'Ctrl+Z' }),
    SEP,
    item('e.copy', 'edit.copy', undefined, { shortcut: 'Ctrl+C' }),
    SEP,
    item('e.clearAnn', 'edit.clear-annotations'),
    item('e.selectAll', 'edit.select-all', undefined, { shortcut: 'Ctrl+A' }),
    item('e.deselectAll', 'edit.deselect-all'),
  ];

  const view = (): MenuItem[] => [
    off('v.autoClose', 'v.autoCloseHint'),
    item('v.refresh', 'refresh', undefined, { shortcut: 'F5' }),
    SEP,
    item('v.dicomOverlay', 'view.overlay', undefined, { shortcut: 'Ctrl+D', checked: o().dicomOverlay }),
    item('v.roiAnn', 'view.annotations', undefined, { shortcut: 'Ctrl+R', checked: o().annotations }),
    item('v.ruler', 'view.ruler', undefined, { checked: o().ruler }),
    item('v.zoomScale', 'view.zoomscale', undefined, { checked: o().zoomScale }),
    item('v.keyImage', 'view.keyimages', undefined, { checked: o().keyImages }),
    item('v.scoutLine', 'scout', undefined, { checked: e.scout() }),
    SEP,
    item('v.header', 'view.header'),
    SEP,
    item('v.floating', 'view.floating', undefined, { checked: c.floatingList() }),
    SEP,
    item('v.mpr', 'mpr.open', undefined, { shortcut: 'Ctrl+M', checked: !!c.mprSeries() }),
    item('v.caption', 'view.caption', undefined, { checked: o().caption }),
    item('v.examListBar', 'view.examlist', undefined, { checked: o().examListBar }),
    item('v.toolbar', 'view.toolbar', undefined, { shortcut: 'Ctrl+B', checked: o().toolbar }),
    item('v.panels', 'view.panels', undefined, { shortcut: 'Ctrl+Shift+B' }),
    item('v.statusBar', 'view.status', undefined, { checked: o().statusBar }),
    SEP,
    item('v.fullScreen', 'view.fullscreen', undefined, { shortcut: 'Ctrl+F', checked: c.fullscreen() }),
    c.isDesktop() ? item('v.nextMonitor', 'view.nextdisplay') : off('v.nextMonitor', 'hint.desktopOnly'),
    item('v.resetWindow', 'view.resetwindow'),
    item('v.popupKey', 'view.popup-key'),
  ];

  /** While the MPR window is open the series grids do not apply: the menu offers the arrangements of its views instead. */
  const mprLayouts = (): MenuItem[] => {
    const current = mprLayout(prefsSvc.prefs().mprLayout).id;
    return MPR_LAYOUTS.map((l) => ({ label: t(l.label), checked: current === l.id, run: run('mpr.layout', l.id) }));
  };

  const layout = (): MenuItem[] => c.mprSeries() ? mprLayouts() : [
    lay(1, 1, 1, '1x1'),
    lay(2, 2, 1, '2x1'),
    lay(2, 1, 2, '1x2'),
    lay(4, 2, 2, '2x2'),
    lay(6, 2, 3, '2x3'),
    lay(9, 3, 3, '3x3'),
    {
      label: t('l.more'),
      children: [
        lay(3, 1, 3, '1x3'),
        lay(3, 3, 1, '3x1'),
        lay(8, 2, 4, '2x4'),
        lay(8, 4, 2, '4x2'),
        lay(12, 3, 4, '3x4'),
        lay(12, 4, 3, '4x3'),
        lay(16, 4, 4, '4x4'),
      ],
    },
    SEP,
    {
      label: t('l.compare'),
      disabled: twoExams(),
      hint: twoExams() ? t('l.compareHint') : undefined,
      children: [
        { label: t('l.each', { n: 1 }), shortcut: 'F6', run: run('layout.compare', 1) },
        { label: t('l.eachOld', { n: 1 }), shortcut: 'Ctrl+F6', run: run('layout.compare-old', 1) },
        { label: t('l.each', { n: 2 }), shortcut: 'F8', run: run('layout.compare', 2) },
        { label: t('l.eachOld', { n: 2 }), shortcut: 'Ctrl+F8', run: run('layout.compare-old', 2) },
        { label: t('l.each', { n: 3 }), shortcut: 'F9', run: run('layout.compare', 3) },
        { label: t('l.eachOld', { n: 3 }), shortcut: 'Ctrl+F9', run: run('layout.compare-old', 3) },
      ],
    },
    item('l.all', 'layout.all', undefined, { shortcut: 'F7' }),
    item('l.twin', 'layout.twin', undefined, { disabled: twoExams() }),
    item('l.chest', 'layout.chest', undefined, { shortcut: 'F11' }),
    SEP,
    item('l.stack', 'layout.stack'),
    item('l.tile', 'layout.tile'),
    SEP,
    item('l.syncNumber', 'sync.number', undefined, { shortcut: 'Alt+N', checked: e.syncMode() === 'number' }),
    item('l.syncPosition', 'sync.position', undefined, { shortcut: 'Alt+P', checked: e.syncMode() === 'position' }),
    item('l.syncSeries', 'sync.number', undefined, { checked: e.syncMode() === 'number' }),
    item('l.syncAll', 'sync', undefined, { shortcut: 'Alt+S', checked: e.syncMode() !== 'none' }),
  ];

  const imageProcess = (): MenuItem[] => [
    tool('arrow', undefined, 'm.arrow'),
    tool('zoom'),
    tool('magnify'),
    tool('pan'),
    SEP,
    { label: t('m.wl'), children: [tool('wl', undefined, 'm.wlSingle'), tool('wl-series', undefined, 'm.wlSeries'), tool('wl-all', undefined, 'm.wlAll'), SEP, item('m.wlAuto', 'auto-wl')] },
    item('tool.invert', 'invert', undefined, { shortcut: 'I' }),
    item('m.original', 'original'),
    item('m.resetWl', 'wl.reset'),
    SEP,
    { label: t('m.realSize'), children: [item('m.realSizeMode', 'real-size', undefined, { checked: e.realSize() }), item('m.realSizeSetup', 'view.realsize-setup')] },
    SEP,
    item('tool.flip-h', 'flip-h'),
    item('tool.flip-v', 'flip-v'),
    item('tool.rotate-cw', 'rotate-cw'),
    item('tool.rotate-ccw', 'rotate-ccw'),
    item('m.rotateArb', 'rotate'),
    SEP,
    tool('roi-wl-rect'),
    tool('roi-wl-circle'),
  ];

  const annotation = (): MenuItem[] => [
    { label: t('m.roi'), children: [tool('rect-roi', undefined, 'm.rectangle'), tool('ellipse-roi', undefined, 'm.ellipse'), tool('circle-roi', undefined, 'm.circle'), tool('freehand')] },
    SEP,
    tool('measure'),
    off('m.compareMeasure', 'm.compareMeasureHint'),
    tool('angle'),
    tool('angle2'),
    tool('annotation'),
    tool('arrow-line'),
    tool('freehand'),
    tool('bisect'),
    tool('line'),
    tool('crossline'),
    item('tool.pseudo-color', 'pseudo-color'),
    tool('picking'),
    tool('profile'),
    SEP,
    tool('probe'),
    tool('rect-pixel'),
    tool('circle-pixel'),
    SEP,
    tool('ct-ratio'),
    { label: t('m.scoliosis'), children: [tool('scoliosis-rt', undefined, 'm.rt'), tool('scoliosis-lt', undefined, 'm.lt'), tool('scoliosis-cobb', undefined, 'm.cobb')] },
    { label: t('m.pixelCal'), children: [tool('calibrate-line', undefined, 'm.calLine'), tool('calibrate-disc', undefined, 'm.calDisc'), tool('calibrate-xy', undefined, 'm.calXY')] },
    SEP,
    item('m.reset', 'edit.clear-annotations'),
  ];

  const toolMenu = (): MenuItem[] => [
    item('m.report', 'exam.worklist', undefined, { shortcut: 'F2', hint: t('m.reportHint') }),
    off('m.comments', 'cm.hintUnsupported'),
    off('m.dictate', 'm.dictateHint'),
    item('m.play', 'play', undefined, { checked: e.playing() }),
    SEP,
    { label: t('m.rearrange'), children: [item('m.byInstance', 'tool.rearrange', 'instance'), item('m.byPosition', 'tool.rearrange', 'position'), item('m.reverse', 'tool.rearrange', 'reverse')] },
    off('m.rearrangeManual', 'm.rearrangeManualHint'),
    off('m.spine'),
    off('m.stitch'),
    off('m.mask'),
    off('m.dest'),
    off('m.dsa'),
  ];

  const wlMenu = (): MenuItem[] => {
    const modality = exam()?.modality ?? '';
    const presets = cur().wl.filter((p) => p.modality === '*' || !modality || p.modality === modality);
    return [
      item('m.editWl', 'edit.wl'),
      SEP,
      ...(presets.length ? presets.map((p, i) => ({ label: `${preset(i, p.name)} (${p.center} / ${p.width})`, run: run('wl.preset', p.id) })) : [off('m.noWlPresets')]),
    ];
  };

  const lutMenu = (): MenuItem[] => [
    item('m.editLut', 'edit.lut'),
    SEP,
    ...cur().lut.map((p, i) => ({ label: preset(i, p.name), run: run('lut.preset', p.id) })),
  ];

  const sharpenMenu = (): MenuItem[] => [
    item('m.editSharpen', 'edit.sharpen'),
    SEP,
    { label: `[00] ${t('m.off')}`, run: run('sharpen.off') },
    ...cur().sharpen.map((p, i) => ({ label: preset(i, p.name), run: run('sharpen.preset', p.id) })),
  ];

  const hangingMenu = (): MenuItem[] => [
    item('m.editHanging', 'edit.hanging'),
    SEP,
    item('m.nextRow', 'hanging.next', undefined, { shortcut: 'Page Down' }),
    item('m.prevRow', 'hanging.prev', undefined, { shortcut: 'Page Up' }),
  ];

  const macroMenu = (): MenuItem[] => [
    item('m.macroEdit', 'macro.edit'),
    e.recording() ? item('m.stopRec', 'macro.stop') : item('m.recMacro', 'macro.record'),
    SEP,
    ...(cur().macros.length ? cur().macros.map((m) => ({ label: m.name, run: run('macro.run', m.id) })) : [off('m.noMacros')]),
  ];

  const optionMenu = (): MenuItem[] => [
    item('m.prefs', 'opt.prefs'),
    ...(c.canManageServers() ? [item('m.servers', 'opt.servers')] : []),
    c.isDesktop() ? item('m.conference', 'opt.conference') : off('m.conference', 'hint.desktopOnly'),
    item('m.toolbarCfg', 'opt.toolbar'),
    SEP,
    c.updates.enabled() ? item('m.update', 'opt.update') : off('m.update', 'm.updateHint'),
    item('m.about', 'opt.about'),
    item('m.help', 'opt.about'),
  ];

  return [
    { label: t('menu.file'), items: file },
    { label: t('menu.edit'), items: edit },
    { label: t('menu.view'), items: view },
    { label: t('menu.layout'), items: layout },
    { label: t('menu.imageProcess'), items: imageProcess },
    { label: t('menu.annotation'), items: annotation },
    { label: t('menu.tool'), items: toolMenu },
    { label: t('menu.wlPreset'), items: wlMenu },
    { label: t('menu.lutPreset'), items: lutMenu },
    { label: t('menu.sharpenPreset'), items: sharpenMenu },
    { label: t('menu.hangingPreset'), items: hangingMenu },
    { label: t('menu.macro'), items: macroMenu },
    { label: t('menu.option'), items: optionMenu },
  ];
}
