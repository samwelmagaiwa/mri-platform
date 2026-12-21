import { PrefsService } from '../core/prefs.service';
import { TopMenu } from '../ui/menubar.component';
import { MenuItem, SEP } from '../ui/menu.model';
import { ViewerCommands } from './viewer-commands';
import { ViewerEngine } from './viewer-engine';

const NOT_AVAILABLE = 'Not available in this version.';

/** The menu bar of the reference viewer: File, Edit, View, Layout, Image Process, Annotation, Tool, presets, Macro, Option. */
export function buildMenus(c: ViewerCommands, e: ViewerEngine, prefsSvc: PrefsService): TopMenu[] {
  const run = (cmd: string, arg?: string | number | boolean) => () => void c.exec(cmd, arg);
  const item = (label: string, cmd: string, arg?: string | number | boolean, extra: Partial<MenuItem> = {}): MenuItem => ({ label, run: run(cmd, arg), ...extra });
  const off = (label: string, hint = NOT_AVAILABLE): MenuItem => ({ label, disabled: true, hint });
  const tool = (label: string, id: string, shortcut?: string): MenuItem => ({ label, shortcut, checked: e.tool() === id, run: run('tool', id) });
  const lay = (label: string, spec: string, shortcut?: string): MenuItem => item(label, 'layout', spec, { shortcut });
  const cur = () => prefsSvc.prefs();
  const o = () => cur().overlay;
  const exam = () => e.activeExam();
  const hasServerExam = () => !!exam()?.studyId;

  const file = (): MenuItem[] => [
    item('Open WorkList', 'exam.worklist'),
    item('Save', 'file.save-image'),
    item('Save Annotations and Key Images', 'file.save-reading', undefined, { shortcut: 'Ctrl+S', disabled: !hasServerExam() }),
    item('Close', 'file.close'),
    SEP,
    item('Previous Exam', 'exam.prev', undefined, { disabled: e.exams().length < 2 }),
    item('Next Exam', 'exam.next', undefined, { disabled: e.exams().length < 2 }),
    off('Reserve Exam', 'Exams are kept by the server; there is nothing to reserve.'),
    item('Close All', 'file.close'),
    SEP,
    { label: 'Export...', disabled: !hasServerExam(), children: [item('Current image (PNG)...', 'file.save-image'), item('Whole exam (DICOMDIR archive)...', 'file.export-exam')] },
    off('Import...', 'Use the “DICOM CD-R Open” tab of the worklist.'),
    off('Batch Import...', 'Use the “DICOM CD-R Open” tab of the worklist.'),
    SEP,
    item('Send DICOM File...', 'file.send-scp', undefined, { disabled: !hasServerExam() }),
    item('Send DICOM File To Folder...', 'file.export-exam', undefined, { disabled: !hasServerExam() }),
    off('Send DICOM File To E-mail...', 'Disabled for patient-data protection; use Refer To… in the worklist.'),
    off('Send DICOM File To EMR Folder...', 'No EMR folder is configured.'),
    SEP,
    off('Open DICOM File...', 'Use the “DICOM CD-R Open” tab of the worklist.'),
    off('Open Non-DICOM File...', 'Only DICOM images can be opened.'),
    SEP,
    off('TWAIN Select Source...', 'No scanner support.'),
    off('TWAIN Acquire...', 'No scanner support.'),
    SEP,
    item('Print...', 'file.print', undefined, { shortcut: 'Ctrl+P' }),
    off('Print Setup...', 'Choose the printer in the Print dialog.'),
    SEP,
    item('LogOff...', 'file.logoff'),
    item('Exit', 'file.exit'),
  ];

  const edit = (): MenuItem[] => [
    item('Hide Selected Images', 'edit.hide', undefined, { shortcut: 'Del' }),
    item('Undo Hidden Images', 'edit.undo', undefined, { shortcut: 'Ctrl+Z' }),
    SEP,
    item('Copy to Clipboard', 'edit.copy', undefined, { shortcut: 'Ctrl+C' }),
    SEP,
    item('Overlay Delete All', 'edit.clear-annotations'),
    item('Select All', 'edit.select-all', undefined, { shortcut: 'Ctrl+A' }),
    item('Deselect All', 'edit.deselect-all'),
  ];

  const view = (): MenuItem[] => [
    off('Auto Close', 'The window closes with the Close button.'),
    item('Refresh', 'refresh', undefined, { shortcut: 'F5' }),
    SEP,
    item('DICOM Overlay', 'view.overlay', undefined, { shortcut: 'Ctrl+D', checked: o().dicomOverlay }),
    item('ROI / Annotation', 'view.annotations', undefined, { shortcut: 'Ctrl+R', checked: o().annotations }),
    item('Ruler', 'view.ruler', undefined, { checked: o().ruler }),
    item('Zoom Scale', 'view.zoomscale', undefined, { checked: o().zoomScale }),
    item('KeyImage', 'view.keyimages', undefined, { checked: o().keyImages }),
    item('Scout Line', 'scout', undefined, { checked: e.scout() }),
    SEP,
    item('DICOM Header...', 'view.header'),
    SEP,
    item('Floating Exam List', 'view.floating', undefined, { checked: c.floatingList() }),
    SEP,
    item('MPR / 3D...', 'mpr.open', undefined, { shortcut: 'Ctrl+M', checked: !!c.mprSeries() }),
    item('Caption', 'view.caption', undefined, { checked: o().caption }),
    item('ExamList Bar', 'view.examlist', undefined, { checked: o().examListBar }),
    item('Toolbar', 'view.toolbar', undefined, { shortcut: 'Ctrl+B', checked: o().toolbar }),
    item('Status Bar', 'view.status', undefined, { checked: o().statusBar }),
    SEP,
    item('Full Screen', 'view.fullscreen', undefined, { shortcut: 'Ctrl+F', checked: c.fullscreen() }),
    item('Move to Next Monitor', 'view.nextdisplay'),
    item('Reset Window Position', 'view.resetwindow'),
    item('Popup KeyImage', 'view.popup-key'),
  ];

  const layout = (): MenuItem[] => [
    lay('1 Series (1 X 1)', '1x1'),
    lay('2 Series (2 X 1)', '2x1'),
    lay('2 Series (1 X 2)', '1x2'),
    lay('4 Series (2 X 2)', '2x2'),
    lay('6 Series (2 X 3)', '2x3'),
    lay('9 Series (3 X 3)', '3x3'),
    SEP,
    {
      label: 'Compare Exam',
      disabled: e.exams().length < 2,
      hint: e.exams().length < 2 ? 'Open two exams (Open Exam ( Compare Exams ) in the worklist).' : undefined,
      children: [
        item('1 Series each', 'layout.compare', 1, { shortcut: 'F6' }),
        item('1 Series each (old – new)', 'layout.compare-old', 1, { shortcut: 'Ctrl+F6' }),
        item('2 Series each', 'layout.compare', 2, { shortcut: 'F8' }),
        item('2 Series each (old – new)', 'layout.compare-old', 2, { shortcut: 'Ctrl+F8' }),
        item('3 Series each', 'layout.compare', 3, { shortcut: 'F9' }),
        item('3 Series each (old – new)', 'layout.compare-old', 3, { shortcut: 'Ctrl+F9' }),
      ],
    },
    item('All Series', 'layout.all', undefined, { shortcut: 'F7' }),
    item('Twin All Series', 'layout.twin', undefined, { disabled: e.exams().length < 2 }),
    item('Chest CT View', 'layout.chest', undefined, { shortcut: 'F11' }),
    SEP,
    item('Stack View', 'layout.stack'),
    item('Tile View', 'layout.tile'),
    SEP,
    item('Slice Number Sync', 'sync.number', undefined, { shortcut: 'Alt+N', checked: e.syncMode() === 'number' }),
    item('Slice Position Sync', 'sync.position', undefined, { shortcut: 'Alt+P', checked: e.syncMode() === 'position' }),
    item('Series Layout Sync All', 'sync.number', undefined, { checked: e.syncMode() === 'number' }),
    item('ImageSync All', 'sync', undefined, { shortcut: 'Alt+S', checked: e.syncMode() !== 'none' }),
  ];

  const imageProcess = (): MenuItem[] => [
    tool('Arrow', 'arrow'),
    tool('Zoom', 'zoom'),
    tool('Magnify Glass', 'magnify'),
    tool('Panning', 'pan'),
    SEP,
    { label: 'W/L', children: [tool('Single image', 'wl'), tool('Series', 'wl-series'), tool('All', 'wl-all'), SEP, item('Auto', 'auto-wl')] },
    item('Inverse', 'invert', undefined, { shortcut: 'I' }),
    item('Display Original', 'original'),
    item('Reset W/L', 'wl.reset'),
    SEP,
    { label: 'Real Size', children: [item('Real Size Mode', 'real-size', undefined, { checked: e.realSize() }), item('Real Size Display Setting...', 'view.realsize-setup')] },
    SEP,
    item('Flip Horizontal', 'flip-h'),
    item('Flip Vertical', 'flip-v'),
    item('Rotate CW 90', 'rotate-cw'),
    item('Rotate CCW 90', 'rotate-ccw'),
    item('Arbitrary Rotate...', 'rotate'),
    SEP,
    tool('Rect ROI Image Processing', 'roi-wl-rect'),
    tool('Circle ROI Image Processing', 'roi-wl-circle'),
  ];

  const annotation = (): MenuItem[] => [
    { label: 'ROI', children: [tool('Rectangle', 'rect-roi'), tool('Ellipse', 'ellipse-roi'), tool('Circle', 'circle-roi'), tool('Freehand', 'freehand')] },
    SEP,
    tool('Measure', 'measure'),
    off('Compare Measure', 'Measure in a Compare Exam layout instead.'),
    tool('Angle', 'angle'),
    tool('Angle-2 Line', 'angle2'),
    tool('Annotation', 'annotation'),
    tool('Arrow Line', 'arrow-line'),
    tool('Freehand', 'freehand'),
    tool('Bisect', 'bisect'),
    tool('Line', 'line'),
    tool('Cross Line', 'crossline'),
    item('Pseudo Color', 'pseudo-color'),
    tool('Picking', 'picking'),
    tool('Profile', 'profile'),
    SEP,
    tool('Point Pixel View', 'probe'),
    tool('Rect Pixel View', 'rect-pixel'),
    tool('Circle Pixel View', 'circle-pixel'),
    SEP,
    tool('Chest CT Ratio', 'ct-ratio'),
    { label: 'Scoliosis', children: [tool('RT', 'scoliosis-rt'), tool('LT', 'scoliosis-lt'), tool('Cobb', 'scoliosis-cobb')] },
    { label: 'Pixel Calibration', children: [tool('Line', 'calibrate-line'), tool('Circular Disc', 'calibrate-disc'), tool('Orthogonal XY', 'calibrate-xy')] },
    SEP,
    item('Reset', 'edit.clear-annotations'),
  ];

  const toolMenu = (): MenuItem[] => [
    item('Report', 'exam.worklist', undefined, { shortcut: 'F2', hint: 'Reports are written in the worklist window.' }),
    off('Comments...', 'Not supported by the PACS server.'),
    off('Dictate', 'No dictation service is connected.'),
    item('Play', 'play', undefined, { checked: e.playing() }),
    SEP,
    { label: 'Rearrange Image...', children: [item('By instance number', 'tool.rearrange', 'instance'), item('By slice position', 'tool.rearrange', 'position'), item('Reverse order', 'tool.rearrange', 'reverse')] },
    off('Rearrange Image (Manual)...', 'Use Rearrange Image… (by number, position or reversed).'),
    off('Select spine image', NOT_AVAILABLE),
    off('Image Stitching', NOT_AVAILABLE),
    off('Select Mask Image', NOT_AVAILABLE),
    off('Select Destination Image', NOT_AVAILABLE),
    off('DSA', NOT_AVAILABLE),
  ];

  const wlMenu = (): MenuItem[] => {
    const modality = exam()?.modality ?? '';
    const presets = cur().wl.filter((p) => p.modality === '*' || !modality || p.modality === modality);
    return [
      item('Edit W/L Preset...', 'edit.wl'),
      SEP,
      ...(presets.length ? presets.map((p, i) => item(`[${String(i + 1).padStart(2, '0')}] ${p.name} (${p.center} / ${p.width})`, 'wl.preset', p.id)) : [off('(no presets for this modality)')]),
    ];
  };

  const lutMenu = (): MenuItem[] => [
    item('Edit LUT Preset...', 'edit.lut'),
    SEP,
    ...cur().lut.map((p, i) => item(`[${String(i + 1).padStart(2, '0')}] ${p.name}`, 'lut.preset', p.id)),
  ];

  const sharpenMenu = (): MenuItem[] => [
    item('Edit Sharpen Preset...', 'edit.sharpen'),
    SEP,
    item('[00] Off', 'sharpen.off'),
    ...cur().sharpen.map((p, i) => item(`[${String(i + 1).padStart(2, '0')}] ${p.name}`, 'sharpen.preset', p.id)),
  ];

  const hangingMenu = (): MenuItem[] => [
    item('Edit Hanging Preset...', 'edit.hanging'),
    SEP,
    item('Next row', 'hanging.next', undefined, { shortcut: 'Page Down' }),
    item('Previous row', 'hanging.prev', undefined, { shortcut: 'Page Up' }),
  ];

  const macroMenu = (): MenuItem[] => [
    item('Macro...', 'macro.edit'),
    e.recording() ? item('Stop Recording', 'macro.stop') : item('Record Macro', 'macro.record'),
    SEP,
    ...(cur().macros.length ? cur().macros.map((m) => item(m.name, 'macro.run', m.id)) : [off('(no macros)')]),
  ];

  const optionMenu = (): MenuItem[] => [
    item('Preferences...', 'opt.prefs'),
    item('Conference Folder...', 'opt.conference'),
    item('Toolbar Configuration...', 'opt.toolbar'),
    SEP,
    off('Update Check', 'Updates are installed by the IT department.'),
    item('About...', 'opt.about'),
    item('Help', 'opt.about'),
  ];

  return [
    { label: 'File', items: file },
    { label: 'Edit', items: edit },
    { label: 'View', items: view },
    { label: 'Layout', items: layout },
    { label: 'Image Process', items: imageProcess },
    { label: 'Annotation', items: annotation },
    { label: 'Tool', items: toolMenu },
    { label: 'W/L Preset', items: wlMenu },
    { label: 'LUT Preset', items: lutMenu },
    { label: 'Sharpen Preset', items: sharpenMenu },
    { label: 'Hanging Preset', items: hangingMenu },
    { label: 'Macro', items: macroMenu },
    { label: 'Option', items: optionMenu },
  ];
}
