import { metaData } from '@cornerstonejs/core';
import { registerDefaultProviders, utilities as metadataUtils } from '@cornerstonejs/metadata';
import * as csTools from '@cornerstonejs/tools';
import { CT_BLANK_BELOW_HU, blankValueTest, roiStats } from './measure-tools';
import { CircleRoiTool, EllipticalRoiTool, FreehandRoiTool, RectangleRoiTool, blankTestFor } from './roi-tools';
import { CS_TOOL_CLASSES } from './tools';

describe('blank padding', () => {
  const ct = { modality: 'CT', slope: 1, intercept: -1024, scaled: true };

  it('takes out the filler of a CT and keeps air and tissue', () => {
    const blank = blankValueTest(ct);
    expect([-3024, -2048, -2000, CT_BLANK_BELOW_HU].every(blank)).toBeTrue();
    expect([-1100, -1024, -1000, 0, 40, 3000].some(blank)).toBeFalse();
  });

  it('follows the padding tags, signed or not, before and after rescaling', () => {
    // -2000 stored as two's complement, which is how the metadata hands a signed tag over.
    const signed = { modality: 'MR', padding: 0x10000 - 2000, signed: true, slope: 1, intercept: 0, scaled: true };
    expect(blankValueTest(signed)(-2000)).toBeTrue();
    expect(blankValueTest(signed)(0)).toBeFalse();

    const range = { modality: 'DX', padding: 0, paddingLimit: 10, slope: 2, intercept: 5, scaled: true };
    expect([5, 15, 25].every(blankValueTest(range))).toBeTrue();
    expect(blankValueTest(range)(27)).toBeFalse();
    expect(blankValueTest({ ...range, scaled: false })(10)).toBeTrue();
  });

  it('leaves images without a tag alone unless they are CT', () => {
    const blank = blankValueTest({ modality: 'MR', slope: 1, intercept: 0, scaled: true });
    expect([-4096, 0, 12].some(blank)).toBeFalse();
    expect(blankValueTest({ ...ct, scaled: false })(-1000)).toBeTrue(); // stored -1000 is -2024 HU
    expect(blankValueTest({ ...ct, scaled: false })(0)).toBeFalse(); // stored 0 is -1024 HU
  });

  it('leaves them out of the window-from-ROI statistics', () => {
    const frame = { data: [-3024, -3024, -1000, 40], cols: 2, rows: 2 };
    const s = roiStats(frame, 'rect', [[0, 0], [1, 1]], blankValueTest(ct))!;
    expect([s.count, s.min, s.max, s.mean]).toEqual([2, -1000, 40, -480]);
    expect(roiStats(frame, 'rect', [[0, 0], [1, 0]], blankValueTest(ct))).toBeNull();
  });
});

describe('ROI tools', () => {
  const imageId = 'wadors:/test/roi-padding/frames/1';

  beforeAll(async () => {
    registerDefaultProviders(); // what registering the image loader does in the app
    await metadataUtils.addDicomWebInstance(imageId, {
      '00080060': { vr: 'CS', Value: ['MR'] },
      '00280103': { vr: 'US', Value: [1] },
      '00280120': { vr: 'SS', Value: [-2000] },
      '00281052': { vr: 'DS', Value: [0] },
      '00281053': { vr: 'DS', Value: [1] },
    });
  });

  it('reads the padding of a loaded image from its metadata', () => {
    expect(metaData.get('imagePixelModule', imageId)).toBeDefined();
    expect(blankTestFor(imageId)(-2000)).toBeTrue();
    expect(blankTestFor(imageId)(0)).toBeFalse();
    expect(blankTestFor(undefined)(-3024)).toBeFalse();
  });

  it('are the ones the viewer registers, under the names Cornerstone gives them', () => {
    const ours = [RectangleRoiTool, EllipticalRoiTool, CircleRoiTool, FreehandRoiTool];
    const theirs = [csTools.RectangleROITool, csTools.EllipticalROITool, csTools.CircleROITool, csTools.PlanarFreehandROITool];
    expect(ours.map((t) => t.toolName)).toEqual(theirs.map((t) => t.toolName));
    for (const tool of ours) expect(CS_TOOL_CLASSES as readonly unknown[]).toContain(tool);
  });

  it('work out their figures without the filler, and give none when there is nothing else', () => {
    // The image Cornerstone would hand the tool; only its modality matters here.
    spyOn(csTools.BaseTool.prototype as never, 'getTargetImageData' as never).and.returnValue({ metadata: { Modality: 'CT' } } as never);
    for (const Tool of [RectangleRoiTool, EllipticalRoiTool, CircleRoiTool, FreehandRoiTool]) {
      const tool = new Tool();
      (tool as unknown as { getTargetImageData(id: string): unknown }).getTargetImageData(`imageId:${imageId}`);
      const calculator = tool.configuration['statsCalculator'];

      for (const value of [-3024, -3024, -1000, -900]) calculator.statsCallback({ value });
      const stats = calculator.getStatistics();
      expect([stats.mean.value, stats.min.value, stats.max.value]).toEqual([-950, -1000, -900]);

      calculator.statsCallback({ value: -3024 });
      expect(calculator.getStatistics().mean?.value).toBeUndefined();
    }
  });
});
