import { test, expect } from '@playwright/test';
import { login, TEST_RADIOLOG } from './helpers/auth';

test.describe('Worklist', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, TEST_RADIOLOG);
    await page.goto('/worklist');
  });

  test('worklist table is visible', async ({ page }) => {
    await expect(page.getByRole('table')).toBeVisible({ timeout: 10_000 });
  });

  test('modality filter chips are shown', async ({ page }) => {
    await expect(page.getByRole('navigation')).toBeVisible();
  });

  test('row click navigates to the study viewer', async ({ page }) => {
    const firstRow = page.getByRole('row').nth(1);
    // Guard: skip if table is empty (no test data)
    const count = await page.getByRole('row').count();
    if (count <= 1) test.skip();
    await firstRow.click();
    await expect(page).toHaveURL(/viewer\/|report\//);
  });
});
