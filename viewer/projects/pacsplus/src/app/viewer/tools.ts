import * as csTools from '@cornerstonejs/tools';
import { CircleRoiTool, EllipticalRoiTool, FreehandRoiTool, RectangleRoiTool } from './roi-tools';
import type { TranslationKey } from '../core/i18n/en';
import type { Translate } from '../core/i18n/translate';

/** How a toolbox entry behaves when clicked. */
export type ToolKind = 'mouse' | 'action' | 'toggle';

export interface ToolDef {
  id: string;
  icon: string;
  kind: ToolKind;
  /** Cornerstone tool bound to the left button while this tool is active (mouse tools). */
  cs?: string;
  /** Extra behaviour layered on the Cornerstone tool (calibration, ratio, ROI window …). */
  mode?: 'wl' | 'calibrate-line' | 'calibrate-disc' | 'calibrate-xy' | 'ct-ratio' | 'roi-wl-rect' | 'roi-wl-circle' | 'profile';
  /** Dictionary key of the hint shown in the status bar while this tool is active. */
  hintKey?: TranslationKey;
}

const T = (d: ToolDef): ToolDef => d;

/** Every tool of the toolbox / menus. Cornerstone class names come from the `toolName` statics. */
export const TOOLS: ToolDef[] = [
  T({ id: 'arrow', icon: 'arrow', kind: 'mouse' }),
  T({ id: 'zoom', icon: 'zoom', kind: 'mouse', cs: csTools.ZoomTool.toolName }),
  T({ id: 'magnify', icon: 'magnify', kind: 'mouse', cs: csTools.MagnifyTool.toolName }),
  T({ id: 'pan', icon: 'pan', kind: 'mouse', cs: csTools.PanTool.toolName }),
  T({ id: 'wl', icon: 'wl', kind: 'mouse', cs: csTools.WindowLevelTool.toolName, mode: 'wl' }),
  T({ id: 'wl-series', icon: 'wl-series', kind: 'mouse', cs: csTools.WindowLevelTool.toolName, mode: 'wl' }),
  T({ id: 'wl-all', icon: 'wl-all', kind: 'mouse', cs: csTools.WindowLevelTool.toolName, mode: 'wl' }),
  T({ id: 'auto-wl', icon: 'auto-wl', kind: 'action' }),
  T({ id: 'invert', icon: 'invert', kind: 'toggle' }),
  T({ id: 'flip-h', icon: 'flip-h', kind: 'action' }),
  T({ id: 'flip-v', icon: 'flip-v', kind: 'action' }),
  T({ id: 'rotate-cw', icon: 'rotate-cw', kind: 'action' }),
  T({ id: 'rotate-ccw', icon: 'rotate-ccw', kind: 'action' }),
  T({ id: 'measure', icon: 'measure', kind: 'mouse', cs: csTools.LengthTool.toolName }),
  T({ id: 'line', icon: 'measure', kind: 'mouse', cs: csTools.LengthTool.toolName }),
  T({ id: 'angle', icon: 'angle', kind: 'mouse', cs: csTools.AngleTool.toolName }),
  T({ id: 'angle2', icon: 'cobb', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'cobb', icon: 'cobb', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'bisect', icon: 'bisect', kind: 'mouse', cs: csTools.AngleTool.toolName, hintKey: 'tool.hintBisect' }),
  T({ id: 'crossline', icon: 'crossline', kind: 'mouse', cs: csTools.BidirectionalTool.toolName }),
  T({ id: 'rect-roi', icon: 'rect-roi', kind: 'mouse', cs: csTools.RectangleROITool.toolName }),
  T({ id: 'ellipse-roi', icon: 'ellipse-roi', kind: 'mouse', cs: csTools.EllipticalROITool.toolName }),
  T({ id: 'circle-roi', icon: 'circle-roi', kind: 'mouse', cs: csTools.CircleROITool.toolName }),
  T({ id: 'freehand', icon: 'freehand', kind: 'mouse', cs: csTools.PlanarFreehandROITool.toolName }),
  T({ id: 'probe', icon: 'probe', kind: 'mouse', cs: csTools.ProbeTool.toolName }),
  T({ id: 'picking', icon: 'probe', kind: 'mouse', cs: csTools.ProbeTool.toolName }),
  T({ id: 'rect-pixel', icon: 'rect-roi', kind: 'mouse', cs: csTools.RectangleROITool.toolName }),
  T({ id: 'circle-pixel', icon: 'circle-roi', kind: 'mouse', cs: csTools.CircleROITool.toolName }),
  T({ id: 'annotation', icon: 'annotation', kind: 'mouse', cs: csTools.ArrowAnnotateTool.toolName }),
  T({ id: 'arrow-line', icon: 'arrow-line', kind: 'mouse', cs: csTools.ArrowAnnotateTool.toolName }),
  T({ id: 'profile', icon: 'measure', kind: 'mouse', cs: csTools.LengthTool.toolName, mode: 'profile' }),
  T({ id: 'ct-ratio', icon: 'ct-ratio', kind: 'mouse', cs: csTools.LengthTool.toolName, mode: 'ct-ratio' }),
  T({ id: 'scoliosis-rt', icon: 'scoliosis', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'scoliosis-lt', icon: 'scoliosis', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'scoliosis-cobb', icon: 'scoliosis', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'calibrate-line', icon: 'calibrate', kind: 'mouse', cs: csTools.LengthTool.toolName, mode: 'calibrate-line' }),
  T({ id: 'calibrate-disc', icon: 'calibrate', kind: 'mouse', cs: csTools.CircleROITool.toolName, mode: 'calibrate-disc' }),
  T({ id: 'calibrate-xy', icon: 'calibrate', kind: 'mouse', cs: csTools.LengthTool.toolName, mode: 'calibrate-xy' }),
  T({ id: 'roi-wl-rect', icon: 'rect-roi', kind: 'mouse', cs: csTools.RectangleROITool.toolName, mode: 'roi-wl-rect' }),
  T({ id: 'roi-wl-circle', icon: 'circle-roi', kind: 'mouse', cs: csTools.CircleROITool.toolName, mode: 'roi-wl-circle' }),
  T({ id: 'scout', icon: 'scout', kind: 'toggle' }),
  T({ id: 'key-image', icon: 'key-image', kind: 'action' }),
  T({ id: 'reset', icon: 'reset', kind: 'action' }),
  T({ id: 'real-size', icon: 'real-size', kind: 'toggle' }),
  T({ id: 'pseudo-color', icon: 'pseudo-color', kind: 'toggle' }),
  T({ id: 'sync', icon: 'sync', kind: 'toggle' }),
];

export const TOOL_BY_ID = new Map(TOOLS.map((t) => [t.id, t]));

/** Tooltip / menu / status-bar text of a tool in the current language (dictionary key `tool.<id>`; a unit test checks every tool has one). */
export function toolLabel(t: Translate, id: string): string {
  return t(`tool.${id}` as TranslationKey);
}

/** Cornerstone classes registered once per window. */
export const CS_TOOL_CLASSES = [
  csTools.ZoomTool, csTools.MagnifyTool, csTools.PanTool, csTools.WindowLevelTool, csTools.LengthTool, csTools.AngleTool,
  csTools.CobbAngleTool, csTools.BidirectionalTool, RectangleRoiTool, EllipticalRoiTool, CircleRoiTool,
  FreehandRoiTool, csTools.ProbeTool, csTools.ArrowAnnotateTool, csTools.ReferenceLinesTool,
] as const;

/** Tools that draw annotations: they stay passive (editable) while another tool is active. */
export const ANNOTATION_TOOLS: string[] = [
  csTools.LengthTool.toolName, csTools.AngleTool.toolName, csTools.CobbAngleTool.toolName, csTools.BidirectionalTool.toolName,
  csTools.RectangleROITool.toolName, csTools.EllipticalROITool.toolName, csTools.CircleROITool.toolName,
  csTools.PlanarFreehandROITool.toolName, csTools.ProbeTool.toolName, csTools.ArrowAnnotateTool.toolName,
];

/** Whether choosing this toolbox entry lets the user draw a measurement or marking. */
export const drawsAnnotation = (id: string): boolean => ANNOTATION_TOOLS.includes(TOOL_BY_ID.get(id)?.cs ?? '');

/** Plain navigation tools that are switched off while another tool owns the button. */
export const VIEW_TOOLS: string[] = [csTools.ZoomTool.toolName, csTools.MagnifyTool.toolName, csTools.PanTool.toolName, csTools.WindowLevelTool.toolName];
