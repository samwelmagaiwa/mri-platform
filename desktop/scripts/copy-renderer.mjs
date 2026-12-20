// Copies the production build of the Angular `pacsplus` project into desktop/renderer.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '..', '..', 'viewer', 'dist', 'pacsplus', 'browser');
const dst = resolve(here, '..', 'renderer');
if (!existsSync(join(src, 'index.html'))) {
  console.error(`No Angular build found at ${src}. Run "npm run pacsplus:build -- --configuration production" in viewer/ first.`);
  process.exit(1);
}
rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true });
console.log(`renderer copied to ${dst}`);
