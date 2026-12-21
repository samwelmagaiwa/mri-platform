import {
  Enums, RenderingEngine, cache, getRenderingEngine, metaData, setVolumesForViewports, volumeLoader,
} from '@cornerstonejs/core';
import * as csTools from '@cornerstonejs/tools';
import { ToolGroupManager } from '@cornerstonejs/tools';
import { ViewSeries } from '../exam.model';

export type MprPlane = 'axial' | 'coronal' | 'sagittal';
export type MprBlend = 'avg' | 'mip' | 'minip';

export const MPR_PLANES: readonly MprPlane[] = ['axial', 'coronal', 'sagittal'];
/** Reference-line colours: the viewer's red / green / yellow accents (see styles.scss). */
export const PLANE_COLORS: Record<MprPlane, string> = { axial: '#e8584f', coronal: '#4cae4c', sagittal: '#e8d44d' };
export const VR_PRESETS: readonly { id: string; label: string; modalities: string[] }[] = [
  { id: 'CT-Bone', label: 'Bone', modalities: ['CT'] },
  { id: 'CT-Lung', label: 'Lung', modalities: ['CT'] },
  { id: 'CT-Soft-Tissue', label: 'Soft tissue', modalities: ['CT'] },
  { id: 'CT-Chest-Vessels', label: 'Vessels', modalities: ['CT'] },
  { id: 'CT-MIP', label: 'MIP', modalities: ['CT'] },
  { id: 'MR-Default', label: 'Default', modalities: ['MR', 'PT', 'NM'] },
  { id: 'MR-Angio', label: 'Angio', modalities: ['MR', 'PT', 'NM'] },
  { id: 'MR-MIP', label: 'MIP', modalities: ['MR', 'PT', 'NM'] },
];

const RE_ID = 'pp-mpr-engine';
const TG_MPR = 'pp-mpr-tools';
const TG_3D = 'pp-mpr-3d-tools';
const BACKGROUND: [number, number, number] = [0, 0, 0];
const SLAB_STEPS_MM = [1, 3, 5, 10, 20, 40];

export interface MprElements {
  axial: HTMLElement;
  coronal: HTMLElement;
  sagittal: HTMLElement;
  volume: HTMLElement;
}

export const PLANE_IDS: Record<MprPlane, string> = { axial: 'mpr-axial', coronal: 'mpr-coronal', sagittal: 'mpr-sagittal' };
const VOLUME_VIEWPORT_ID = 'mpr-3d';

type SlabViewport = {
  setSlabThickness(mm: number): void;
  setBlendMode(mode: unknown): void;
  setProperties(p: Record<string, unknown>): void;
  setCamera?(c: Record<string, unknown>): void;
  resetCamera(o?: Record<string, unknown>): void;
  render(): void;
  getProperties(): { voiRange?: { lower: number; upper: number } };
  canvasToWorld(p: [number, number]): number[];
};

function readVoi(imageId: string): { lower: number; upper: number } | null {
  const lut = metaData.get('voiLutModule', imageId) as { windowCenter?: number | number[]; windowWidth?: number | number[] } | undefined;
  const c = Array.isArray(lut?.windowCenter) ? lut?.windowCenter[0] : lut?.windowCenter;
  const w = Array.isArray(lut?.windowWidth) ? lut?.windowWidth[0] : lut?.windowWidth;
  if (typeof c !== 'number' || typeof w !== 'number' || !Number.isFinite(c) || !(w > 0)) return null;
  return { lower: c - w / 2, upper: c + w / 2 };
}

/**
 * Multi-planar reconstruction of one image series: axial / coronal / sagittal views of the same volume with linked
 * crosshairs, thick-slab MIP/MinIP/average, and a volume-rendered 3D view. It owns a separate Cornerstone rendering
 * engine so the reading stacks underneath are left untouched, and frees the volume when disposed.
 */
export class MprController {
  private readonly volumeId = `cornerstoneStreamingImageVolume:pp-mpr-${Date.now().toString(36)}`;
  private volume: { load(cb?: unknown): void; destroy?(): void } | null = null;
  private disposed = false;
  private voi: { lower: number; upper: number } | null = null;
  private viewportIds: string[] = [];

  constructor(private readonly els: MprElements) {}

  /** Creates the viewports and starts streaming the volume. Resolves when the planes are showing. */
  async start(series: ViewSeries, onProgress: (done: number, total: number) => void): Promise<void> {
    const imageIds = series.images.map((i) => i.imageId);
    this.voi = readVoi(imageIds[Math.floor(imageIds.length / 2)]);
    const re = new RenderingEngine(RE_ID);
    const T = Enums.ViewportType;
    const O = Enums.OrientationAxis;
    const plane = (p: MprPlane, o: Enums.OrientationAxis) => ({ viewportId: PLANE_IDS[p], type: T.ORTHOGRAPHIC, element: this.els[p] as HTMLDivElement, defaultOptions: { orientation: o, background: BACKGROUND } });
    re.setViewports([
      plane('axial', O.AXIAL), plane('coronal', O.CORONAL), plane('sagittal', O.SAGITTAL),
      { viewportId: VOLUME_VIEWPORT_ID, type: T.VOLUME_3D, element: this.els.volume as HTMLDivElement, defaultOptions: { background: BACKGROUND } },
    ]);
    this.viewportIds = [...MPR_PLANES.map((p) => PLANE_IDS[p]), VOLUME_VIEWPORT_ID];
    this.setupTools(re.id);

    const volume = await volumeLoader.createAndCacheVolume(this.volumeId, { imageIds });
    if (this.disposed) { this.freeVolume(); return; }
    this.volume = volume as unknown as typeof this.volume;
    const total = imageIds.length;
    this.volume?.load(({ framesLoaded }: { framesLoaded: number }) => onProgress(Math.min(framesLoaded, total), total));
    await setVolumesForViewports(re, [{ volumeId: this.volumeId }], this.viewportIds);
    if (this.disposed) return;
    for (const p of MPR_PLANES) {
      const vp = this.viewport(PLANE_IDS[p]);
      if (this.voi) vp?.setProperties({ voiRange: this.voi });
    }
    this.viewport(VOLUME_VIEWPORT_ID)?.setProperties({ preset: series.modality === 'CT' ? 'CT-Bone' : 'MR-Default' });
    re.renderViewports(this.viewportIds);
  }

  private setupTools(renderingEngineId: string): void {
    for (const cls of [csTools.CrosshairsTool, csTools.StackScrollTool, csTools.WindowLevelTool, csTools.ZoomTool, csTools.PanTool, csTools.TrackballRotateTool]) {
      try { csTools.addTool(cls as never); } catch { /* already registered */ }
    }
    const B = csTools.Enums.MouseBindings;
    this.destroyToolGroups();
    const mpr = ToolGroupManager.createToolGroup(TG_MPR);
    const vol = ToolGroupManager.createToolGroup(TG_3D);
    if (!mpr || !vol) throw new Error('The MPR tools could not be created.');
    for (const p of MPR_PLANES) mpr.addViewport(PLANE_IDS[p], renderingEngineId);
    vol.addViewport(VOLUME_VIEWPORT_ID, renderingEngineId);

    mpr.addTool(csTools.CrosshairsTool.toolName, {
      getReferenceLineColor: (viewportId: string) => PLANE_COLORS[(MPR_PLANES.find((p) => PLANE_IDS[p] === viewportId) ?? 'axial')],
      getReferenceLineControllable: () => true,
      getReferenceLineDraggableRotatable: () => true,
      getReferenceLineSlabThicknessControlsOn: () => true,
    });
    mpr.addTool(csTools.StackScrollTool.toolName);
    mpr.addTool(csTools.WindowLevelTool.toolName);
    mpr.addTool(csTools.ZoomTool.toolName);
    mpr.addTool(csTools.PanTool.toolName);
    mpr.setToolActive(csTools.CrosshairsTool.toolName, { bindings: [{ mouseButton: B.Primary }] });
    mpr.setToolActive(csTools.WindowLevelTool.toolName, { bindings: [{ mouseButton: B.Secondary }] });
    mpr.setToolActive(csTools.PanTool.toolName, { bindings: [{ mouseButton: B.Auxiliary }] });
    mpr.setToolActive(csTools.StackScrollTool.toolName, { bindings: [{ mouseButton: B.Wheel }] });
    mpr.setToolActive(csTools.ZoomTool.toolName, { bindings: [{ mouseButton: B.Primary, modifierKey: csTools.Enums.KeyboardBindings.Ctrl }] });

    vol.addTool(csTools.TrackballRotateTool.toolName);
    vol.addTool(csTools.ZoomTool.toolName);
    vol.addTool(csTools.PanTool.toolName);
    vol.setToolActive(csTools.TrackballRotateTool.toolName, { bindings: [{ mouseButton: B.Primary }] });
    vol.setToolActive(csTools.ZoomTool.toolName, { bindings: [{ mouseButton: B.Secondary }, { mouseButton: B.Wheel }] });
    vol.setToolActive(csTools.PanTool.toolName, { bindings: [{ mouseButton: B.Auxiliary }] });
  }

  viewport(id: string): SlabViewport | undefined {
    return getRenderingEngine(RE_ID)?.getViewport(id) as unknown as SlabViewport | undefined;
  }

  /** The viewport of a plane, for the AI mask layer. */
  planeViewport(p: MprPlane): SlabViewport | undefined {
    return this.viewport(PLANE_IDS[p]);
  }

  /** Thickness of the reformatted slab in mm (1 = a plain slice) and how it is combined. */
  setSlab(mm: number, blend: MprBlend): void {
    const B = Enums.BlendModes;
    const thickness = SLAB_STEPS_MM.includes(mm) ? mm : 1;
    const mode = thickness === 1 ? B.COMPOSITE : blend === 'mip' ? B.MAXIMUM_INTENSITY_BLEND : blend === 'minip' ? B.MINIMUM_INTENSITY_BLEND : B.AVERAGE_INTENSITY_BLEND;
    for (const p of MPR_PLANES) {
      const vp = this.viewport(PLANE_IDS[p]);
      if (!vp) continue;
      vp.setBlendMode(mode);
      vp.setSlabThickness(thickness);
      vp.render();
    }
  }

  setPreset(id: string): void {
    const vp = this.viewport(VOLUME_VIEWPORT_ID);
    vp?.setProperties({ preset: id });
    vp?.render();
  }

  setWindow(center: number, width: number): void {
    for (const p of MPR_PLANES) {
      const vp = this.viewport(PLANE_IDS[p]);
      vp?.setProperties({ voiRange: { lower: center - width / 2, upper: center + width / 2 } });
      vp?.render();
    }
  }

  /** Back to the opening position, window and slab. */
  reset(): void {
    for (const id of this.viewportIds) {
      const vp = this.viewport(id);
      vp?.resetCamera();
    }
    for (const p of MPR_PLANES) {
      if (this.voi) this.viewport(PLANE_IDS[p])?.setProperties({ voiRange: this.voi });
    }
    this.setSlab(1, 'avg');
    getRenderingEngine(RE_ID)?.renderViewports(this.viewportIds);
  }

  resize(): void {
    getRenderingEngine(RE_ID)?.resize(true, false);
  }

  dispose(): void {
    this.disposed = true;
    this.destroyToolGroups();
    try { getRenderingEngine(RE_ID)?.destroy(); } catch { /* already gone */ }
    this.freeVolume();
  }

  private destroyToolGroups(): void {
    for (const id of [TG_MPR, TG_3D]) {
      if (ToolGroupManager.getToolGroup(id)) ToolGroupManager.destroyToolGroup(id);
    }
  }

  private freeVolume(): void {
    try { cache.removeVolumeLoadObject(this.volumeId); } catch { /* not cached */ }
    this.volume = null;
  }
}
