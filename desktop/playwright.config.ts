import { defineConfig } from '@playwright/test';

/** End-to-end tests of the packaged-shape app: Electron is launched from `dist/` with the built renderer in `renderer/`. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1, // one Electron instance at a time (single-instance lock)
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list']],
});
