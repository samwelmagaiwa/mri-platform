// Tiny CDP driver for smoke-testing the Electron app. Usage: node cdp.mjs <js-file-or-expression> [screenshot.png]
import { readFileSync, writeFileSync } from 'node:fs';

const [, , exprArg, shot] = process.argv;
const expr = exprArg && exprArg.endsWith('.js') ? readFileSync(exprArg, 'utf8') : exprArg;
const targets = await (await fetch('http://127.0.0.1:9333/json')).json();
const want = process.env.PAGE ?? 'app://pacsplus';
const page = targets.find((t) => t.type === 'page' && t.url.includes(want)) ?? targets.find((t) => t.type === 'page');
if (!page) { console.log('no page', JSON.stringify(targets)); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
console.log('page:', page.url);
if (expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result, null, 2));
}
if (shot) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(shot, Buffer.from(r.result.data, 'base64'));
  console.log('screenshot ->', shot);
}
ws.close();
