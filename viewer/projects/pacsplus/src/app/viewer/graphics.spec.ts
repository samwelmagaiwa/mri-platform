import { destroyRenderingEngine, graphicsOf, volumesLostGraphics } from './graphics';

function fakeContext(log: string[], name: string, lost = false) {
  return {
    isContextLost: () => lost,
    getExtension: (ext: string) => (ext === 'WEBGL_lose_context' ? { loseContext: () => log.push(`lose ${name}`) } : null),
  };
}

/** An engine shaped like Cornerstone's: the pool sits on the inner object of the wrapper. */
function fakeEngine(log: string[], contexts: (ReturnType<typeof fakeContext> | null)[], wrapped = true) {
  const inner = { contextPool: { getAllContexts: () => contexts.map((gl) => ({ getOpenGLRenderWindow: () => ({ getContext: () => gl }) })) } };
  const destroy = () => log.push('destroy');
  return wrapped ? { _implementation: inner, destroy } : { ...inner, destroy };
}

const lostEvent = (renderingEngineId: string) => new CustomEvent('lost', { detail: { renderingEngineId } });

describe('graphics contexts', () => {
  for (const [shape, wrapped] of [['the wrapper', true], ['the engine itself', false]] as const) {
    it(`closes ${shape} and then hands every context back`, () => {
      const log: string[] = [];
      destroyRenderingEngine(fakeEngine(log, [fakeContext(log, 'a'), null, fakeContext(log, 'b')], wrapped));
      expect(log).toEqual(['destroy', 'lose a', 'lose b']);
    });
  }

  it('copes with no engine, and with one that has no contexts', () => {
    const log: string[] = [];
    destroyRenderingEngine(undefined);
    destroyRenderingEngine({ destroy: () => log.push('destroy') });
    expect(log).toEqual(['destroy']);
    expect(graphicsOf(null)).toEqual([]);
  });

  it('reports a loss only when the live engine of that id has lost the context its volumes use', () => {
    const lost = fakeEngine([], [fakeContext([], 'a', true)]);
    const fine = fakeEngine([], [fakeContext([], 'a'), fakeContext([], 'spare', true)]);
    expect(volumesLostGraphics(lostEvent('mpr'), 'mpr', lost)).toBeTrue();
    expect(volumesLostGraphics(lostEvent('stack'), 'mpr', lost)).toBeFalse();
    expect(volumesLostGraphics(lostEvent('mpr'), 'mpr', fine)).toBeFalse();
    expect(volumesLostGraphics(lostEvent('mpr'), 'mpr', undefined)).toBeFalse();
  });
});
