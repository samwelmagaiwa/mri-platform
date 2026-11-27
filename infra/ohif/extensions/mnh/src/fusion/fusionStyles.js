/**
 * Styles for the fusion controls, scoped under .mnh-fusion and drawn from OHIF's theme variables
 * (HSL triples, with fallbacks), so they sit with OHIF's own viewport corner controls.
 */
const c = (name, fallback, alpha) => `hsl(var(--${name}, ${fallback})${alpha ? ` / ${alpha}` : ''})`;

export const FUSION_CSS = `
.mnh-fusion { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: 6px; background: ${c('muted', '236 54% 13%', 0.9)}; color: ${c('foreground', '0 0% 100%')}; font-size: 12px; pointer-events: auto; white-space: nowrap; }
.mnh-fusion__label { color: ${c('primary', '214 98% 60%')}; font-weight: 600; }
.mnh-fusion__select { height: 22px; padding: 0 4px; border: 1px solid ${c('input', '216 41% 22%')}; border-radius: 4px; background: ${c('background', '236 62% 5%')}; color: inherit; font: inherit; }
.mnh-fusion__range { width: 90px; accent-color: ${c('primary', '214 98% 60%')}; }
.mnh-fusion__value { min-width: 32px; color: ${c('muted-foreground', '200 47% 68%')}; text-align: right; }
`;
