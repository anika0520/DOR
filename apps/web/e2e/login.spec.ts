import { test, expect } from '@playwright/test';

test.describe('DOR Login and Onboarding Flow', () => {
  test('renders login page with branding and demo accounts', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('text=DOR')).toBeVisible();
    await expect(page.locator('text=दूरियों के पार, अपनों से जुड़ी एक डोर')).toBeVisible();
    await expect(page.locator('text=Sign in to your family')).toBeVisible();
    await expect(page.locator('text=Anika Sharma')).toBeVisible();
    await expect(page.locator('text=Meena Sharma')).toBeVisible();
  });

  test('signs in with demo child account and redirects to dashboard', async ({ page }) => {
    await page.goto('/');

    // Select Anika Sharma demo account
    await page.click('text=Anika Sharma');
    await page.click('button:has-text("Get OTP")');

    // Verify OTP step
    await expect(page.locator('text=Verify OTP')).toBeVisible();
    await page.click('button:has-text("Verify & Enter DOR")');

    // Should navigate to dashboard
    await expect(page).toHaveURL(/.*\/dashboard/);
    await expect(page.locator('text=Today\'s Family Pulse')).toBeVisible();
  });
});
