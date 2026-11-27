/**
 * Styles for the DICOM Tags panel, scoped under .mnh-tags and drawn from OHIF's own theme
 * variables (HSL triples, with fallbacks) so the panel matches the side panels beside it.
 * Rendered inline by the panel, so nothing changes outside it.
 */
const c = (name, fallback, alpha) => `hsl(var(--${name}, ${fallback})${alpha ? ` / ${alpha}` : ''})`;

export const PANEL_CSS = `
.mnh-tags { display: flex; flex-direction: column; height: 100%; min-height: 0; color: ${c('foreground', '0 0% 100%')}; font-size: 12px; }
.mnh-tags__head { padding: 8px 8px 6px; border-bottom: 1px solid ${c('input', '216 41% 22%')}; display: grid; gap: 6px; }
.mnh-tags__tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; padding: 2px; border-radius: 6px; background: ${c('muted', '236 54% 13%')}; }
.mnh-tags__tab { padding: 5px 4px; border: 0; border-radius: 4px; background: transparent; color: ${c('muted-foreground', '200 47% 68%')}; font: inherit; cursor: pointer; white-space: nowrap; }
.mnh-tags__tab:hover { color: ${c('foreground', '0 0% 100%')}; }
.mnh-tags__tab.is-active { background: ${c('primary', '214 98% 60%', 0.25)}; color: ${c('foreground', '0 0% 100%')}; }
.mnh-tags__search { width: 100%; box-sizing: border-box; padding: 5px 8px; border: 1px solid ${c('input', '216 41% 22%')}; border-radius: 4px; background: ${c('background', '236 62% 5%')}; color: inherit; font: inherit; }
.mnh-tags__search:focus { outline: none; border-color: ${c('primary', '214 98% 60%')}; }
.mnh-tags__position, .mnh-tags__note { margin: 0; color: ${c('muted-foreground', '200 47% 68%')}; }
.mnh-tags__note { font-style: italic; }
.mnh-tags__body { flex: 1; min-height: 0; overflow: auto; }
.mnh-tags__empty { margin: 16px 8px; color: ${c('muted-foreground', '200 47% 68%')}; text-align: center; }
.mnh-tags__table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.mnh-tags__table th { position: sticky; top: 0; z-index: 1; padding: 4px; background: ${c('muted', '236 54% 13%')}; color: ${c('muted-foreground', '200 47% 68%')}; font-weight: 500; text-align: left; }
.mnh-tags__table th:nth-child(1) { width: 22px; }
.mnh-tags__table th:nth-child(2) { width: 82px; }
.mnh-tags__table th:nth-child(3) { width: 26px; }
.mnh-tags__table th:nth-child(4) { width: 38%; }
.mnh-tags__table td { padding: 3px 4px; border-bottom: 1px solid ${c('input', '216 41% 22%', 0.5)}; vertical-align: top; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mnh-tags__row:hover td { background: ${c('primary', '214 98% 60%', 0.08)}; }
.mnh-tags__row.is-sequence td { color: ${c('primary', '214 98% 60%')}; }
.mnh-tags__row.is-item td { color: ${c('muted-foreground', '200 47% 68%')}; font-style: italic; }
.mnh-tags__mono { font-family: ui-monospace, Consolas, monospace; font-size: 11px; }
.mnh-tags__value { user-select: text; }
.mnh-tags__star { padding: 0; border: 0; background: none; color: ${c('muted-foreground', '200 47% 68%')}; font-size: 13px; line-height: 1; cursor: pointer; }
.mnh-tags__star:hover, .mnh-tags__star.is-on { color: #f5c542; }
.mnh-tags__group { padding: 8px; }
.mnh-tags__group + .mnh-tags__group { border-top: 1px solid ${c('input', '216 41% 22%', 0.5)}; }
.mnh-tags__group h3 { margin: 0 0 6px; color: ${c('primary', '214 98% 60%')}; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
.mnh-tags__group dl { margin: 0; display: grid; gap: 4px; }
.mnh-tags__field { display: grid; grid-template-columns: 40% 1fr; gap: 8px; }
.mnh-tags__field dt { color: ${c('muted-foreground', '200 47% 68%')}; }
.mnh-tags__field dd { margin: 0; overflow-wrap: anywhere; user-select: text; }
`;
