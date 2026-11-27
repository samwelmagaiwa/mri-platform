/**
 * Styles for the MNH cine player, scoped under .mnh-cine and drawn from OHIF's theme variables
 * (HSL triples, with fallbacks). Placed where OHIF places its own player: bottom centre of the
 * viewport.
 */
const c = (name, fallback, alpha) => `hsl(var(--${name}, ${fallback})${alpha ? ` / ${alpha}` : ''})`;

export const CINE_CSS = `
.mnh-cine { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 10; display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 6px; background: ${c('muted', '236 54% 13%', 0.92)}; color: ${c('foreground', '0 0% 100%')}; font-size: 12px; pointer-events: auto; user-select: none; box-shadow: 0 2px 8px rgb(0 0 0 / .4); }
.mnh-cine__btn { display: inline-grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
.mnh-cine__btn:hover { background: ${c('primary', '214 98% 60%', 0.2)}; }
.mnh-cine__play { color: ${c('primary', '214 98% 60%')}; font-size: 16px; }
.mnh-cine__loop { color: ${c('muted-foreground', '200 47% 68%')}; }
.mnh-cine__loop.is-on { color: ${c('primary', '214 98% 60%')}; background: ${c('primary', '214 98% 60%', 0.15)}; }
.mnh-cine__fps { display: inline-flex; align-items: center; gap: 6px; margin: 0 4px; color: ${c('muted-foreground', '200 47% 68%')}; }
.mnh-cine__fps input[type=range] { width: 110px; accent-color: ${c('primary', '214 98% 60%')}; }
.mnh-cine__fps input[type=number] { width: 40px; padding: 2px 4px; border: 1px solid ${c('input', '216 41% 22%')}; border-radius: 4px; background: ${c('background', '236 62% 5%')}; color: ${c('foreground', '0 0% 100%')}; font: inherit; }
`;
