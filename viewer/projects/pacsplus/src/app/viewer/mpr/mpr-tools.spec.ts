import { MPR_TOOLS, isTemporary, markTemporary, mprToolFor } from './mpr-tools';

describe('MPR left-button tools', () => {
  it('has one shortcut per tool and none that the views already use', () => {
    const keys = MPR_TOOLS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain('I');
    expect(new Set(MPR_TOOLS.map((t) => t.id)).size).toBe(MPR_TOOLS.length);
  });

  it('follows the buttons of the viewer toolbox that have a counterpart', () => {
    expect(mprToolFor('measure')).toBe('length');
    expect(mprToolFor('arrow')).toBe('crosshairs');
    expect(mprToolFor('ellipse-roi')).toBe('ellipse');
  });

  it('leaves the left button alone for every other button', () => {
    for (const id of ['wl', 'zoom', 'calibrate-line', 'ct-ratio', 'constructor', '']) expect(mprToolFor(id)).withContext(id).toBeNull();
  });

  it('marks a measurement of these views so that it is never saved', () => {
    const a = { metadata: { toolName: 'Length' } };
    expect(isTemporary(a)).toBeFalse();
    markTemporary(a);
    expect(isTemporary(a)).toBeTrue();
    expect(isTemporary({})).toBeFalse();
  });
});
