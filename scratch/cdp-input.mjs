// CDP real-input driver: node cdp-input.mjs drag x1 y1 x2 y2 | key <key> <ctrl|none> | click x y
const [, , kind, ...a] = process.argv;
const targets = await (await fetch('http://127.0.0.1:9333/json')).json();
const want = process.env.PAGE ?? '#/viewer';
const page = targets.find((t) => t.type === 'page' && t.url.includes(want));
if (!page) { console.log('no page', targets.map((t) => t.url)); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
if (kind === 'drag') {
  const [x1, y1, x2, y2] = a.map(Number);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1 });
  await mouse('mousePressed', x1, y1);
  for (let i = 1; i <= 12; i++) { await mouse('mouseMoved', x1 + ((x2 - x1) * i) / 12, y1 + ((y2 - y1) * i) / 12); await new Promise((r) => setTimeout(r, 15)); }
  await mouse('mouseReleased', x2, y2);
} else if (kind === 'click') {
  const [x, y] = a.map(Number);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y);
} else if (kind === 'key') {
  const [key, mod] = a; const modifiers = mod === 'ctrl' ? 2 : 0;
  const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, modifiers, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
}
console.log('done', kind);
ws.close();
