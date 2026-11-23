import { test, expect } from '@playwright/test';
import { login, logout, TEST_ADMIN, TEST_RADIOLOG } from './helpers/auth';

test.describe('Authentication', () => {
  test('redirects unauthenticated users to /login', async ({ page }) => {
    await page.goto('/worklist');
    await expect(page).toHaveURL(/login/);
  });

  test('admin can log in and reaches the worklist', async ({ page }) => {
    await login(page, TEST_ADMIN);
    await expect(page).toHaveURL(/worklist/);
    await expect(page.getByRole('navigation')).toBeVisible();
  });

  test('radiologist can log in', async ({ page }) => {
    await login(page, TEST_RADIOLOG);
    await expect(page).toHaveURL(/worklist/);
  });

  test('logout navigates back to /login', async ({ page }) => {
    await login(page, TEST_ADMIN);
    // Open the user menu (avatar button in the top bar)
    await page.locator('button').filter({ hasText: /[A-Z]/ }).first().click();
    await page.getByRole('menuitem', { name: /logout/i }).click();
    await expect(page).toHaveURL('/login');
  });

  test('invalid credentials shows an error', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/username|login/i).fill('nobody');
    await page.getByLabel(/password/i).fill('wrong');
    await page.getByRole('button', { name: /sign in|log in/i }).click();
    await expect(page.getByText(/invalid|incorrect|unauthorized/i)).toBeVisible({ timeout: 5_000 });
  });
});
