import { VR_VIEWS, isVrViewId, vrView } from './vr-views';

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('3D standard views', () => {
  it('has the six views once each, with distinct letters', () => {
    expect(VR_VIEWS.map((v) => v.id).sort()).toEqual(['anterior', 'inferior', 'left', 'posterior', 'right', 'superior']);
    expect(new Set(VR_VIEWS.map((v) => v.letter)).size).toBe(6);
  });
  it('gives unit directions with an up vector at right angles to the viewing direction', () => {
    for (const v of VR_VIEWS) {
      expect(Math.hypot(...v.normal)).withContext(v.id).toBeCloseTo(1, 6);
      expect(Math.hypot(...v.up)).withContext(v.id).toBeCloseTo(1, 6);
      expect(dot(v.normal, v.up)).withContext(v.id).toBe(0);
    }
  });
  it('puts opposite views on opposite sides', () => {
    const pairs = [['anterior', 'posterior'], ['left', 'right'], ['superior', 'inferior']];
    for (const [a, b] of pairs) expect(dot(vrView(a)!.normal, vrView(b)!.normal)).toBe(-1);
  });
  it('looks at the patient from the front for the anterior view (DICOM y runs to the back)', () => {
    expect(vrView('anterior')!.normal).toEqual([0, -1, 0]);
    expect(vrView('anterior')!.up).toEqual([0, 0, 1]);
  });
  it('recognises only its own ids', () => {
    expect(isVrViewId('left')).toBeTrue();
    for (const bad of ['', 'top', null, 3, {}, '__proto__', 'LEFT']) expect(isVrViewId(bad)).withContext(String(bad)).toBeFalse();
    expect(vrView('__proto__')).toBeUndefined();
  });
});
