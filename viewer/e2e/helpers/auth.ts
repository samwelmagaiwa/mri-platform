import { Page } from '@playwright/test';

/** Login credentials that must be overridden via env for each test run. */
export const TEST_ADMIN    = { login: process.env['E2E_ADMIN_USER']    ?? 'admin',       password: process.env['E2E_ADMIN_PASS']    ?? '' };
export const TEST_RADIOLOG = { login: process.env['E2E_RAD_USER']      ?? 'radiologist', password: process.env['E2E_RAD_PASS']      ?? '' };
export const TEST_CLINICIAN= { login: process.env['E2E_CLIN_USER']     ?? 'clinician',   password: process.env['E2E_CLIN_PASS']     ?? '' };

export async function login(page: Page, creds: { login: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel(/username|login/i).fill(creds.login);
  await page.getByLabel(/password/i).fill(creds.password);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL(/worklist|dashboard|clinician-portal/, { timeout: 10_000 });
}

export async function logout(page: Page) {
  // Click the user avatar / menu button, then Logout
  await page.getByRole('button', { name: /logout|sign out/i }).first().click();
  await page.waitForURL('/login', { timeout: 5_000 });
}
