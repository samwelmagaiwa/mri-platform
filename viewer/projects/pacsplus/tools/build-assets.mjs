/**
 * Prepares the files the Angular builder cannot produce on its own:
 *  - public/workers/decode.js : the Cornerstone image-decoding web worker, bundled with esbuild
 *  - public/wasm/*.wasm       : the codec binaries the worker loads at run time (same origin, so
 *                               the desktop app's Content-Security-Policy needs no relaxation)
 * Run through `npm run pacsplus:assets` (the pacsplus build/serve scripts do it first).
 */
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const nm = join(root, 'node_modules', '@cornerstonejs');
const out = join(root, 'projects', 'pacsplus', 'public');

rmSync(join(out, 'workers'), { recursive: true, force: true });
rmSync(join(out, 'wasm'), { recursive: true, force: true });
mkdirSync(join(out, 'workers'), { recursive: true });
mkdirSync(join(out, 'wasm'), { recursive: true });

await build({
  entryPoints: [join(nm, 'dicom-image-loader', 'dist', 'esm', 'decodeImageFrameWorker.js')],
  outfile: join(out, 'workers', 'decode.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  external: ['fs', 'path'],
  logLevel: 'warning',
});

const wasm = [
  ['codec-charls', 'charlswasm_decode.wasm'],
  ['codec-libjpeg-turbo-8bit', 'libjpegturbowasm_decode.wasm'],
  ['codec-openjpeg', 'openjpegwasm_decode.wasm'],
  ['codec-openjph', 'openjphjs.wasm'],
  ['codec-libjxl', 'jpegxlwasm_decode.wasm'],
];
for (const [pkg, file] of wasm) {
  const src = join(nm, pkg, 'dist', file);
  if (!existsSync(src)) { console.warn(`missing ${src}`); continue; }
  copyFileSync(src, join(out, 'wasm', file));
}
console.log('pacsplus assets ready');
