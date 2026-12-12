import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

test.describe('Medication management', () => {
  test('child sees doses and adherence, and adds a medicine', async ({ page }) => {
    await signIn(page, 'Anika Sharma');
    await page.getByRole('button', { name: 'Medicines' }).first().click();
    await expect(page.getByRole('heading', { name: "Today's doses" })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Adherence' })).toBeVisible();
    await expect(page.getByText('Amlodipine 5mg').first()).toBeVisible();

    const name = `Vitamin D3 ${Date.now() % 10000}`;
    await page.getByRole('button', { name: 'Add medicine' }).click();
    await page.getByLabel('Medicine', { exact: true }).fill(name);
    await page.getByLabel('When', { exact: true }).fill('Morning, after breakfast');
    await page.getByLabel('Reminder times').fill('09:15');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Medicine added')).toBeVisible();
    await expect(page.getByText(name).first()).toBeVisible();
  });

  test('parent marks a dose as taken', async ({ page }) => {
    await signIn(page, 'Meena Sharma');
    // A fresh medicine due within the hour (or just past it) always offers a "take" action today.
    const ist = new Date(Date.now() + 5.5 * 3600000);
    const hour = ist.getUTCHours() < 22 ? ist.getUTCHours() + 1 : ist.getUTCHours() - 1;
    const time = `${String(hour).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
    const name = `Calcium ${Date.now() % 100000}`;
    const token = await page.evaluate(() => localStorage.getItem('token'));
    const res = await page.request.post(`${process.env.E2E_API_URL || 'http://localhost:8000'}/family/default/medications`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { name, dosage: '1 tablet', schedule: 'Daily', reminder_times: time },
    });
    expect(res.ok()).toBeTruthy();
    await page.goto('/parent#medicines');
    await expect(page.getByRole('heading', { name: "Today's medicines" })).toBeVisible();
    const row = page.locator('div.rounded-3xl', { hasText: name }).first();
    await row.getByRole('button', { name: /taken|Took it early/ }).first().click();
    await expect(page.getByText(`${name} marked as taken`)).toBeVisible();
    await expect(row.getByText(/Taken at/)).toBeVisible();
  });
});
