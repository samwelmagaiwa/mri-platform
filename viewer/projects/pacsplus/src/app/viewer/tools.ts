import * as csTools from '@cornerstonejs/tools';

/** How a toolbox entry behaves when clicked. */
export type ToolKind = 'mouse' | 'action' | 'toggle';

export interface ToolDef {
  id: string;
  /** Text shown in the tooltip and menus (the reference client's wording). */
  label: string;
  icon: string;
  kind: ToolKind;
  /** Cornerstone tool bound to the left button while this tool is active (mouse tools). */
  cs?: string;
  /** Extra behaviour layered on the Cornerstone tool (calibration, ratio, ROI window …). */
  mode?: 'wl' | 'calibrate-line' | 'calibrate-disc' | 'calibrate-xy' | 'ct-ratio' | 'roi-wl-rect' | 'roi-wl-circle' | 'profile';
  hint?: string;
}

const T = (d: ToolDef): ToolDef => d;

/** Every tool of the toolbox / menus. Cornerstone class names come from the `toolName` statics. */
export const TOOLS: ToolDef[] = [
  T({ id: 'arrow', label: 'Arrow (select)', icon: 'arrow', kind: 'mouse' }),
  T({ id: 'zoom', label: 'Zoom', icon: 'zoom', kind: 'mouse', cs: csTools.ZoomTool.toolName }),
  T({ id: 'magnify', label: 'Magnify Glass', icon: 'magnify', kind: 'mouse', cs: csTools.MagnifyTool.toolName }),
  T({ id: 'pan', label: 'Panning', icon: 'pan', kind: 'mouse', cs: csTools.PanTool.toolName }),
  T({ id: 'wl', label: 'W/L (single image)', icon: 'wl', kind: 'mouse', cs: csTools.WindowLevelTool.toolName, mode: 'wl' }),
  T({ id: 'wl-series', label: 'W/L (series)', icon: 'wl-series', kind: 'mouse', cs: csTools.WindowLevelTool.toolName, mode: 'wl' }),
  T({ id: 'wl-all', label: 'W/L (all)', icon: 'wl-all', kind: 'mouse', cs: csTools.WindowLevelTool.toolName, mode: 'wl' }),
  T({ id: 'auto-wl', label: 'W/L (auto)', icon: 'auto-wl', kind: 'action' }),
  T({ id: 'invert', label: 'Inverse', icon: 'invert', kind: 'toggle' }),
  T({ id: 'flip-h', label: 'Flip Horizontal', icon: 'flip-h', kind: 'action' }),
  T({ id: 'flip-v', label: 'Flip Vertical', icon: 'flip-v', kind: 'action' }),
  T({ id: 'rotate-cw', label: 'Rotate CW 90', icon: 'rotate-cw', kind: 'action' }),
  T({ id: 'rotate-ccw', label: 'Rotate CCW 90', icon: 'rotate-ccw', kind: 'action' }),
  T({ id: 'measure', label: 'Measure', icon: 'measure', kind: 'mouse', cs: csTools.LengthTool.toolName }),
  T({ id: 'line', label: 'Line', icon: 'measure', kind: 'mouse', cs: csTools.LengthTool.toolName }),
  T({ id: 'angle', label: 'Angle', icon: 'angle', kind: 'mouse', cs: csTools.AngleTool.toolName }),
  T({ id: 'angle2', label: 'Angle-2 Line', icon: 'cobb', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'cobb', label: 'Cobb Angle', icon: 'cobb', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'bisect', label: 'Bisect', icon: 'bisect', kind: 'mouse', cs: csTools.AngleTool.toolName, hint: 'Three-point angle; the value is the angle between both arms.' }),
  T({ id: 'crossline', label: 'Cross Line', icon: 'crossline', kind: 'mouse', cs: csTools.BidirectionalTool.toolName }),
  T({ id: 'rect-roi', label: 'ROI – Rectangle', icon: 'rect-roi', kind: 'mouse', cs: csTools.RectangleROITool.toolName }),
  T({ id: 'ellipse-roi', label: 'ROI – Ellipse', icon: 'ellipse-roi', kind: 'mouse', cs: csTools.EllipticalROITool.toolName }),
  T({ id: 'circle-roi', label: 'ROI – Circle', icon: 'circle-roi', kind: 'mouse', cs: csTools.CircleROITool.toolName }),
  T({ id: 'freehand', label: 'Freehand', icon: 'freehand', kind: 'mouse', cs: csTools.PlanarFreehandROITool.toolName }),
  T({ id: 'probe', label: 'Point Pixel View', icon: 'probe', kind: 'mouse', cs: csTools.ProbeTool.toolName }),
  T({ id: 'picking', label: 'Picking', icon: 'probe', kind: 'mouse', cs: csTools.ProbeTool.toolName }),
  T({ id: 'rect-pixel', label: 'Rect Pixel View', icon: 'rect-roi', kind: 'mouse', cs: csTools.RectangleROITool.toolName }),
  T({ id: 'circle-pixel', label: 'Circle Pixel View', icon: 'circle-roi', kind: 'mouse', cs: csTools.CircleROITool.toolName }),
  T({ id: 'annotation', label: 'Annotation', icon: 'annotation', kind: 'mouse', cs: csTools.ArrowAnnotateTool.toolName }),
  T({ id: 'arrow-line', label: 'Arrow Line', icon: 'arrow-line', kind: 'mouse', cs: csTools.ArrowAnnotateTool.toolName }),
  T({ id: 'profile', label: 'Profile', icon: 'measure', kind: 'mouse', cs: csTools.LengthTool.toolName, mode: 'profile' }),
  T({ id: 'ct-ratio', label: 'Chest CT Ratio', icon: 'ct-ratio', kind: 'mouse', cs: csTools.LengthTool.toolName, mode: 'ct-ratio' }),
  T({ id: 'scoliosis-rt', label: 'Scoliosis RT', icon: 'scoliosis', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'scoliosis-lt', label: 'Scoliosis LT', icon: 'scoliosis', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'scoliosis-cobb', label: 'Scoliosis Cobb', icon: 'scoliosis', kind: 'mouse', cs: csTools.CobbAngleTool.toolName }),
  T({ id: 'calibrate-line', label: 'Pixel Calibration – Line', icon: 'calibrate', kind: 'mouse', cs: csTools.LengthTool.toolName, mode: 'calibrate-line' }),
  T({ id: 'calibrate-disc', label: 'Pixel Calibration – Circular Disc', icon: 'calibrate', kind: 'mouse', cs: csTools.CircleROITool.toolName, mode: 'calibrate-disc' }),
  T({ id: 'calibrate-xy', label: 'Pixel Calibration – Orthogonal XY', icon: 'calibrate', kind: 'mouse', cs: csTools.LengthTool.toolName, mode: 'calibrate-xy' }),
  T({ id: 'roi-wl-rect', label: 'Rect ROI Image Processing', icon: 'rect-roi', kind: 'mouse', cs: csTools.RectangleROITool.toolName, mode: 'roi-wl-rect' }),
  T({ id: 'roi-wl-circle', label: 'Circle ROI Image Processing', icon: 'circle-roi', kind: 'mouse', cs: csTools.CircleROITool.toolName, mode: 'roi-wl-circle' }),
  T({ id: 'scout', label: 'Scout Line', icon: 'scout', kind: 'toggle' }),
  T({ id: 'key-image', label: 'KeyImage', icon: 'key-image', kind: 'action' }),
  T({ id: 'reset', label: 'Reset', icon: 'reset', kind: 'action' }),
  T({ id: 'real-size', label: 'Real Size', icon: 'real-size', kind: 'toggle' }),
  T({ id: 'pseudo-color', label: 'Pseudo Color', icon: 'pseudo-color', kind: 'toggle' }),
  T({ id: 'sync', label: 'Image Sync', icon: 'sync', kind: 'toggle' }),
];

export const TOOL_BY_ID = new Map(TOOLS.map((t) => [t.id, t]));

/** Cornerstone classes registered once per window. */
export const CS_TOOL_CLASSES = [
  csTools.ZoomTool, csTools.MagnifyTool, csTools.PanTool, csTools.WindowLevelTool, csTools.LengthTool, csTools.AngleTool,
  csTools.CobbAngleTool, csTools.BidirectionalTool, csTools.RectangleROITool, csTools.EllipticalROITool, csTools.CircleROITool,
  csTools.PlanarFreehandROITool, csTools.ProbeTool, csTools.ArrowAnnotateTool, csTools.ReferenceLinesTool,
] as const;

/** Tools that draw annotations: they stay passive (editable) while another tool is active. */
export const ANNOTATION_TOOLS: string[] = [
  csTools.LengthTool.toolName, csTools.AngleTool.toolName, csTools.CobbAngleTool.toolName, csTools.BidirectionalTool.toolName,
  csTools.RectangleROITool.toolName, csTools.EllipticalROITool.toolName, csTools.CircleROITool.toolName,
  csTools.PlanarFreehandROITool.toolName, csTools.ProbeTool.toolName, csTools.ArrowAnnotateTool.toolName,
];

/** Plain navigation tools that are switched off while another tool owns the button. */
export const VIEW_TOOLS: string[] = [csTools.ZoomTool.toolName, csTools.MagnifyTool.toolName, csTools.PanTool.toolName, csTools.WindowLevelTool.toolName];
