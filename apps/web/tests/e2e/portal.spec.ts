import { expect, test } from '@playwright/test';

test.describe('WorkHourTrack Web Portal Responsive & Auth Checks', () => {
  test('login page renders cleanly with no horizontal overflow and supports keyboard navigation', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'WorkHourTrack' })).toBeVisible();
    await expect(page.getByLabel('Work email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByText('Public registration is disabled')).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);

    // Keyboard tab reachability
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
    expect(['INPUT', 'BUTTON', 'A']).toContain(activeTag);
  });

  test('unauthenticated access to protected routes redirects to /login', async ({ page }) => {
    await page.goto('/my-day');
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/reports');
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/management');
    await expect(page).toHaveURL(/\/login/);
  });
});
