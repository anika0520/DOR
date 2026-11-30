import { test, expect } from '@playwright/test';

test.describe('DOR Emergency SOS Workflow', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.click('text=Anika Sharma');
    await page.click('button:has-text("Get OTP")');
    await page.click('button:has-text("Verify & Enter DOR")');
    await expect(page).toHaveURL(/.*\/dashboard/);
  });

  test('triggers and acknowledges emergency SOS alert', async ({ page }) => {
    // Intercept window.confirm for SOS trigger
    page.on('dialog', async dialog => {
      await dialog.accept();
    });

    // Click Simulate SOS button
    const simulateButton = page.locator('button:has-text("Simulate SOS")');
    await simulateButton.click();

    // Verify SOS banner appears
    await expect(page.locator('text=EMERGENCY SOS ALERT ACTIVE')).toBeVisible({ timeout: 10000 });

    // Acknowledge SOS if Acknowledge button is visible
    const ackButton = page.locator('button:has-text("Acknowledge")');
    if (await ackButton.isVisible()) {
      await ackButton.click();
      await expect(page.locator('text=Emergency alert acknowledged!')).toBeVisible();
    }

    // Resolve SOS
    const resolveButton = page.locator('button:has-text("Resolve Emergency")');
    await resolveButton.click();

    await expect(page.locator('text=Resolve Emergency Alert')).toBeVisible();
    await page.fill('textarea', 'Tested via automated Playwright e2e test');
    await page.click('button:has-text("Confirm Resolved")');

    await expect(page.locator('text=Emergency alert marked as resolved!')).toBeVisible();
  });
});
