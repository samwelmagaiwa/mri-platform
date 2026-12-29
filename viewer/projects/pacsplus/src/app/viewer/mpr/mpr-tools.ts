/** What the left mouse button does on the three planes. */
export type MprTool = 'crosshairs' | 'length' | 'angle' | 'rectangle' | 'ellipse' | 'probe';

export interface MprToolDef {
  id: MprTool;
  icon: string;
  /** Dictionary key of the button's name. */
  labelKey: 'mpr.crosshairs' | 'tool.measure' | 'tool.angle' | 'tool.rect-roi' | 'tool.ellipse-roi' | 'tool.probe';
  /** Keyboard shortcut while the reformatted views are open. */
  key: string;
}

export const MPR_TOOLS: readonly MprToolDef[] = [
  { id: 'crosshairs', icon: 'crosshair', labelKey: 'mpr.crosshairs', key: 'C' },
  { id: 'length', icon: 'measure', labelKey: 'tool.measure', key: 'L' },
  { id: 'angle', icon: 'angle', labelKey: 'tool.angle', key: 'A' },
  { id: 'rectangle', icon: 'rect-roi', labelKey: 'tool.rect-roi', key: 'R' },
  { id: 'ellipse', icon: 'ellipse-roi', labelKey: 'tool.ellipse-roi', key: 'E' },
  { id: 'probe', icon: 'probe', labelKey: 'tool.probe', key: 'P' },
];

/** Buttons of the viewer's own toolbox that have a counterpart on the planes. */
const FROM_VIEWER: Readonly<Record<string, MprTool>> = {
  arrow: 'crosshairs', measure: 'length', line: 'length', angle: 'angle', 'rect-roi': 'rectangle', 'ellipse-roi': 'ellipse', probe: 'probe',
};

export function mprToolFor(viewerToolId: string): MprTool | null {
  return Object.hasOwn(FROM_VIEWER, viewerToolId) ? FROM_VIEWER[viewerToolId] : null;
}

/**
 * Measurements drawn on the reformatted views are for looking, not for the record: the reading documents are written
 * against original slices, and an oblique plane has none. They are marked so that nothing saves or acts on them.
 */
export function markTemporary(annotation: { metadata?: object }): void {
  if (annotation.metadata) (annotation.metadata as { ppTemporary?: boolean }).ppTemporary = true;
}

export function isTemporary(annotation: { metadata?: object }): boolean {
  return (annotation.metadata as { ppTemporary?: boolean } | undefined)?.ppTemporary === true;
}
