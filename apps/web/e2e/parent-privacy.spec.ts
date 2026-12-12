import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

test('parent pauses medicine sharing for a child and the backend enforces it', async ({ browser }) => {
  const parentCtx = await browser.newContext();
  const parent = await parentCtx.newPage();
  await signIn(parent, 'Meena Sharma');
  await parent.goto('/parent#privacy');
  await expect(parent.getByRole('heading', { name: 'Privacy Centre' })).toBeVisible();
  const rohan = parent.locator('section', { hasText: 'Rohan Sharma' }).filter({ hasText: 'Medicines' }).first();
  const medsRow = rohan.locator('li', { hasText: 'Medicines' });
  await medsRow.getByRole('switch', { name: 'Can see' }).click();
  await expect(medsRow.getByRole('switch', { name: 'Can see' })).toHaveAttribute('aria-checked', 'false');

  const childCtx = await browser.newContext();
  const child = await childCtx.newPage();
  await signIn(child, 'Rohan Sharma');
  await child.goto('/dashboard#medicines');
  await expect(child.getByText(/restricted sharing medications with you/)).toBeVisible();

  // Access history records the blocked attempt
  await parent.reload();
  await expect(parent.getByText(/was blocked from viewing/).first()).toBeVisible();

  await medsRow.getByRole('switch', { name: 'Can see' }).click();
  await expect(medsRow.getByRole('switch', { name: 'Can see' })).toHaveAttribute('aria-checked', 'true');
  await parentCtx.close();
  await childCtx.close();
});

test('parent message is delivered exactly once and survives a reload', async ({ page }) => {
  await signIn(page, 'Meena Sharma');
  await page.goto('/parent#family');
  const text = `Ate my lunch ${Date.now() % 100000}`;
  await page.getByLabel('Message', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText(text)).toHaveCount(1);
  await page.reload();
  await expect(page.getByText(text)).toHaveCount(1);
});
