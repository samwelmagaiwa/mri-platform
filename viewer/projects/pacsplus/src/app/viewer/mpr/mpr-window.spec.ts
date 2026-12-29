import { DEFAULT_PREFS } from '../../core/prefs.defaults';
import { bodyRegions, groupWindows } from './mpr-window';

const ct = DEFAULT_PREFS.wl;
const names = (list: { name: string }[]) => list.map((p) => p.name);

describe('MPR window presets for the exam', () => {
  it('reads the body regions from the exam, series and body part texts', () => {
    expect([...bodyRegions('CT CHEST/ABD/PELVIC', 'LUNGWINDOW', '')]).toEqual(['chest', 'abdomen']);
    expect([...bodyRegions('CT HEAD', '', '')]).toEqual(['head']);
    expect([...bodyRegions('', '', 'LSPINE')]).toEqual(['spine']);
    expect([...bodyRegions('CTA AORTA')]).toEqual(['angio']);
    expect([...bodyRegions('KNEE', 'Ax PD')]).toEqual([]);
    expect([...bodyRegions('PRACTICAL')]).withContext('"cta" inside a word is not an angiogram').toEqual([]);
  });

  it('offers the windows of a chest exam first and keeps every other one below', () => {
    const g = groupWindows(ct, bodyRegions('CT CHEST'));
    expect(names(g.suggested)).toEqual(['Lung', 'Mediastinum', 'Bone']);
    expect(names(g.other)).toContain('Brain');
    expect(g.suggested.length + g.other.length).toBe(ct.length);
  });

  it('covers every region of a chest, abdomen and pelvis exam', () => {
    expect(names(groupWindows(ct, bodyRegions('CT CHEST/ABD/PELVIC')).suggested)).toEqual(['Lung', 'Mediastinum', 'Abdomen', 'Liver', 'Bone']);
  });

  it('offers the brain windows on a head exam', () => {
    expect(names(groupWindows(ct, bodyRegions('CT BRAIN')).suggested)).toEqual(['Brain', 'Subdural', 'Stroke', 'Bone']);
  });

  it('gives one plain list when the exam names no region', () => {
    const g = groupWindows(ct, bodyRegions('KNEE'));
    expect(g.suggested.length).toBe(ct.length);
    expect(g.other).toEqual([]);
  });

  it('keeps a preset the user made under their own name in the first group', () => {
    const g = groupWindows([...ct, { id: 'mine', name: 'My window', modality: 'CT', center: 0, width: 500 }], bodyRegions('CT CHEST'));
    expect(names(g.suggested)).toContain('My window');
  });

  it('never leaves the first group empty', () => {
    const g = groupWindows([{ name: 'Brain' }], bodyRegions('CT CHEST'));
    expect(names(g.suggested)).toEqual(['Brain']);
    expect(g.other).toEqual([]);
  });
});
