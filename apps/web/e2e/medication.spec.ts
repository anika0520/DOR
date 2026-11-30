import { test, expect } from '@playwright/test';

test.describe('DOR Medication Management Workflow', () => {
  test.beforeEach(async ({ page }) => {
    // Log in first
    await page.goto('/');
    await page.click('text=Anika Sharma');
    await page.click('button:has-text("Get OTP")');
    await page.click('button:has-text("Verify & Enter DOR")');
    await expect(page).toHaveURL(/.*\/dashboard/);
  });

  test('switches to medications tab and records a dose', async ({ page }) => {
    // Click on Medications tab or Medication pulse card
    await page.click('button:has-text("Medications")');

    await expect(page.locator('text=Prescription & Dose Adherence')).toBeVisible();

    // Check if medication card exists (e.g. Amlodipine or Metformin)
    const takenButton = page.locator('button:has-text("Taken")').first();
    if (await takenButton.isVisible()) {
      await takenButton.click();
      // Should show success toast
      await expect(page.locator('text=Dose recorded as TAKEN!')).toBeVisible();
    }
  });
});
