import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * Launches the real app against a server address that nothing listens on and checks what a user sees first:
 * the sign-in screen, the isolation of the page from Node, and a prompt, readable error when the server is
 * unreachable. It needs `npm run build` (dist/) and `npm run renderer` (renderer/) first.
 */

let app: ElectronApplication;
let page: Page;
let userData: string;

test.beforeAll(async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mnh-e2e-'));
  app = await electron.launch({
    args: [path.resolve(__dirname, '..'), `--user-data-dir=${userData}`],
    env: { ...process.env, MNH_PACS_SERVER: 'http://127.0.0.1:9' }, // the discard port: nothing answers
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  await app?.close();
  fs.rmSync(userData, { recursive: true, force: true });
});

test('shows the sign-in form first', async () => {
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('User name')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('the page cannot reach Node or the file system', async () => {
  const exposed = await page.evaluate(() => ({
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
    desktop: typeof (window as unknown as { desktop?: unknown }).desktop,
    origin: location.origin,
  }));
  expect(exposed.require).toBe('undefined');
  expect(exposed.process).toBe('undefined');
  expect(exposed.desktop).toBe('object'); // the narrow, typed bridge only
  expect(exposed.origin).toBe('app://pacsplus');
});

test('an unreachable server fails fast with a readable message', async () => {
  await page.getByLabel('User name').fill('nobody');
  await page.getByLabel('Password').fill('not-a-real-password');
  const started = Date.now();
  await page.getByRole('button', { name: 'Sign in' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText(/cannot be reached/i, { timeout: 20_000 });
  expect(Date.now() - started).toBeLessThan(20_000);
  await expect(alert).toContainText('127.0.0.1:9'); // the address that failed is named
});
