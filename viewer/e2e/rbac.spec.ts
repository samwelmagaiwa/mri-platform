import { test, expect } from '@playwright/test';
import { login, TEST_CLINICIAN, TEST_RADIOLOG } from './helpers/auth';

test.describe('RBAC guards', () => {
  test('CLINICIAN cannot navigate to /admin', async ({ page }) => {
    await login(page, TEST_CLINICIAN);
    await page.goto('/admin');
    // Should be redirected away (to /unauthorized or back to a default route)
    await expect(page).not.toHaveURL(/admin/);
  });

  test('CLINICIAN sees My Patients in the sidebar', async ({ page }) => {
    await login(page, TEST_CLINICIAN);
    await expect(page.getByRole('link', { name: /my patients/i })).toBeVisible({ timeout: 8_000 });
  });

  test('RADIOLOGIST sees Peer Reviews in the sidebar', async ({ page }) => {
    await login(page, TEST_RADIOLOG);
    await expect(page.getByRole('link', { name: /peer reviews/i })).toBeVisible({ timeout: 8_000 });
  });

  test('RADIOLOGIST cannot navigate to /admin', async ({ page }) => {
    await login(page, TEST_RADIOLOG);
    await page.goto('/admin');
    await expect(page).not.toHaveURL('/admin');
  });
});
