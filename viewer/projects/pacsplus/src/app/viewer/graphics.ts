/**
 * The graphics (WebGL) contexts behind Cornerstone's rendering engines. A browser allows only about 16 of them, and
 * takes the oldest away once there are more, whether or not it is in use.
 */

type Context = Pick<WebGLRenderingContext, 'getExtension' | 'isContextLost'>;
type Pooled = { contextPool?: { getAllContexts(): { getOpenGLRenderWindow(): { getContext(): Context | null } }[] } };

/**
 * An engine's contexts, in pool order: the first one draws every volume view. Cornerstone has no public way to reach
 * them; `new RenderingEngine` returns a wrapper and `getRenderingEngine` the engine inside it.
 */
export function graphicsOf(engine: unknown): (Context | null)[] {
  const wrapper = engine as (Pooled & { _implementation?: Pooled }) | null | undefined;
  const pool = (wrapper?._implementation ?? wrapper)?.contextPool;
  return pool?.getAllContexts().map((c) => c.getOpenGLRenderWindow().getContext()) ?? [];
}

/** Closes an engine and hands its contexts back at once; `destroy()` alone keeps them until garbage collection. */
export function destroyRenderingEngine(engine: { destroy(): void } | null | undefined): void {
  if (!engine) return;
  const contexts = graphicsOf(engine);
  engine.destroy();
  for (const gl of contexts) gl?.getExtension('WEBGL_lose_context')?.loseContext();
}

/**
 * Whether a "context lost" event means that the live engine of that id can no longer draw its volumes. An engine
 * closed a moment ago reports the contexts it handed back late and under the same id, so the live one is asked.
 */
export function volumesLostGraphics(event: Event, id: string, live: unknown): boolean {
  const from = (event as CustomEvent<{ renderingEngineId?: string }>).detail?.renderingEngineId;
  return from === id && !!graphicsOf(live)[0]?.isContextLost();
}
