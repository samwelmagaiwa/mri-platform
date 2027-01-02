import { cache, metaData, utilities as csUtilities } from '@cornerstonejs/core';
import * as csTools from '@cornerstonejs/tools';
import { blankValueTest } from './measure-tools';

type BlankTest = (value: number) => boolean;
type Sample = Parameters<InstanceType<typeof csTools.utilities.math.BasicStatsCalculator.InstanceBasicStatsCalculator>['statsCallback']>[0];

const first = (v: unknown): number | undefined => {
  const n = Array.isArray(v) ? v[0] : v;
  return n === undefined || n === null || n === '' ? undefined : Number(n);
};

/** The filler test of one loaded image; `modality` may be given when the caller already knows it. */
export function blankTestFor(imageId: string | undefined, modality?: string): BlankTest {
  if (!imageId) return () => false;
  const pixel = metaData.get('imagePixelModule', imageId) as { pixelPaddingValue?: unknown; pixelPaddingRangeLimit?: unknown; pixelRepresentation?: unknown } | undefined;
  const lut = metaData.get('modalityLutModule', imageId) as { rescaleSlope?: unknown; rescaleIntercept?: unknown } | undefined;
  const series = metaData.get('generalSeriesModule', imageId) as { modality?: string } | undefined;
  // A volume's slices need not be in the image cache; volumes are always loaded rescaled.
  const image = cache.getImage(imageId) as { preScale?: { scaled?: boolean } } | undefined;
  return blankValueTest({
    modality: modality ?? series?.modality,
    padding: first(pixel?.pixelPaddingValue),
    paddingLimit: first(pixel?.pixelPaddingRangeLimit),
    signed: first(pixel?.pixelRepresentation) === 1,
    slope: first(lut?.rescaleSlope) ?? 1,
    intercept: first(lut?.rescaleIntercept) ?? 0,
    scaled: image ? !!image.preScale?.scaled : true,
  });
}

/** A statistics calculator that never sees the filler. With nothing else under the ROI it reports no figures. */
function statsLeavingOut(blank: () => BlankTest) {
  let running: InstanceType<typeof csTools.utilities.math.BasicStatsCalculator.InstanceBasicStatsCalculator> | null = null;
  return {
    statsCallback: (sample: Sample): void => {
      if (typeof sample.value === 'number' && blank()(sample.value)) return;
      running ??= new csTools.utilities.math.BasicStatsCalculator.InstanceBasicStatsCalculator({ storePointData: false });
      running.statsCallback(sample);
    },
    getStatistics: () => {
      const done = running;
      running = null;
      return done ? done.getStatistics() : { array: [] };
    },
  };
}

/**
 * The same tool under the same name, with statistics that leave out the filler. Cornerstone asks for the image it is
 * about to sample through `getTargetImageData`, which is where that image's filler test is picked up.
 */
function leavingOutBlank<T extends { toolName: string }>(Base: T): T {
  // All four are typed as one concrete ROI tool, as Cornerstone's typings of them do not agree; each keeps its own type outside.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- TypeScript requires exactly this shape for a mixin.
  const Sampling = Base as unknown as new (...args: any[]) => csTools.RectangleROITool;
  return class extends Sampling {
    private blank: BlankTest = () => false;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(...args: any[]) {
      super(...args);
      this.configuration['statsCalculator'] = statsLeavingOut(() => this.blank);
    }

    protected override getTargetImageData(targetId: string) {
      const target = super.getTargetImageData(targetId);
      const imageId = targetId.startsWith('imageId:')
        ? targetId.slice('imageId:'.length)
        : cache.getVolume(csUtilities.getVolumeId(targetId))?.imageIds?.[0];
      this.blank = blankTestFor(imageId, (target as { metadata?: { Modality?: string } } | undefined)?.metadata?.Modality);
      return target;
    }
  } as unknown as T;
}

export const RectangleRoiTool = leavingOutBlank(csTools.RectangleROITool);
export const EllipticalRoiTool = leavingOutBlank(csTools.EllipticalROITool);
export const CircleRoiTool = leavingOutBlank(csTools.CircleROITool);
export const FreehandRoiTool = leavingOutBlank(csTools.PlanarFreehandROITool);
