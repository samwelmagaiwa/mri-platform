/** The centred card shared by the sign-in and change-password screens. */
export const AUTH_CARD_STYLES = `
    :host { display: flex; flex-direction: column; height: 100%; }
    .page { flex: 1; display: flex; flex-direction: column; gap: 12px; align-items: center; justify-content: center; background: var(--pp-bg-panel); }
    .card { width: 340px; background: #3c3d41; border: 1px solid #000; box-shadow: 0 8px 30px rgba(0,0,0,.6); padding: 18px 22px 20px; display: flex; flex-direction: column; gap: 10px; }
    h1 { font-size: 15px; font-weight: 600; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
    label { display: flex; flex-direction: column; gap: 3px; color: var(--pp-text-dim); }
    .pp-input { height: 26px; }
    .error { color: #ff8e8a; }
    .notice { color: var(--pp-warn); }
    .hint { margin: 0; color: var(--pp-text-dim); line-height: 1.4; }
    code { color: var(--pp-accent-light); }
    .link { background: none; border: 0; color: var(--pp-accent-light); text-align: left; padding: 0; font-size: 11px; }
    .lang { display: flex; gap: 14px; }
    .lang .link { color: var(--pp-text-dim); }
    .lang .link.on { color: var(--pp-accent-light); font-weight: 600; text-decoration: underline; }
    .pp-btn { height: 26px; margin-top: 4px; }
  `;
