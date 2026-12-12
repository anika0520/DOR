import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

test.describe('Emergency SOS lifecycle', () => {
  test('parent raises SOS, child acknowledges, assigns, resolves', async ({ browser }) => {
    const parentCtx = await browser.newContext();
    const parent = await parentCtx.newPage();
    await signIn(parent, 'Meena Sharma');
    await parent.getByRole('button', { name: /Press for SOS/ }).click();
    await parent.getByRole('button', { name: 'I fell' }).click();
    await parent.getByRole('switch', { name: 'Share my location' }).click(); // no location for this test
    await parent.getByRole('button', { name: /Send SOS now/ }).click();
    await expect(parent.getByText(/Your SOS · Fall/)).toBeVisible();

    const childCtx = await browser.newContext();
    const child = await childCtx.newPage();
    await signIn(child, 'Anika Sharma');
    await child.goto('/dashboard#sos');
    await expect(child.getByText(/Meena needs help · Fall/)).toBeVisible();
    await child.getByRole('button', { name: "I'm on it" }).click();
    await expect(child.getByText(/Acknowledged/).first()).toBeVisible();

    await child.getByRole('button', { name: 'Assign responder' }).click();
    await child.getByText('Sunita Patel').click();
    await child.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(child.getByText('Sunita Patel').first()).toBeVisible();

    // The parent sees live state from the backend
    await parent.reload();
    await expect(parent.getByText('Sunita Patel').first()).toBeVisible();

    await child.getByRole('button', { name: 'Mark resolved' }).click();
    await child.getByLabel('Resolution notes').fill('Verified by Playwright e2e');
    await child.getByRole('button', { name: 'Confirm resolved' }).click();
    await expect(child.getByText('Emergency resolved')).toBeVisible();
    await expect(child.getByText('No open emergencies')).toBeVisible();
    await parentCtx.close();
    await childCtx.close();
  });

  test('parent can cancel their own SOS', async ({ page }) => {
    await signIn(page, 'Meena Sharma');
    await page.getByRole('button', { name: /Press for SOS/ }).click();
    await page.getByRole('button', { name: 'Something else' }).click();
    await page.getByRole('switch', { name: 'Share my location' }).click();
    await page.getByRole('button', { name: /Send SOS now/ }).click();
    await page.getByRole('button', { name: /I'm okay now/ }).click();
    await expect(page.getByText(/SOS cancelled/)).toBeVisible();
  });
});
