import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

test('parent sees who is coming and confirms the work is done', async ({ page }) => {
  await signIn(page, 'Meena Sharma');
  await page.goto('/parent#help');
  const coming = page.getByRole('region', { name: "Who's coming today" });
  await expect(coming.getByText('Sahu Kirana Store').first()).toBeVisible();
  // Desktop: the helper's phone number is shown inline next to "Call".
  await expect(coming.getByRole('link', { name: /Call/ }).first()).toContainText('+91');
  await coming.getByRole('button', { name: 'Work is done' }).first().click();
  await expect(page.getByText(/work is done/i).last()).toBeVisible();
});

test('parent asks family to pay a bill and the child pays it in one tap', async ({ page }) => {
  await signIn(page, 'Meena Sharma');
  await page.goto('/parent#help');
  await page.getByRole('button', { name: 'Ask family to pay a bill' }).click();
  await page.getByLabel('Which bill?').fill('Water bill');
  await page.getByLabel('Amount (₹)').fill('640');
  await page.getByRole('button', { name: 'Send to my family' }).click();
  await expect(page.getByText('Water bill').first()).toBeVisible();

  await signIn(page, 'Anika Sharma');
  const banner = page.getByRole('status').filter({ hasText: 'asked you to pay Water bill' });
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: /Pay ₹640/ }).click();
  await expect(page.getByText(/Paid \(demo payment/)).toBeVisible();
  await expect(banner).toHaveCount(0);
});

test('parent logs blood pressure and the child sees it on the trend', async ({ page }) => {
  await signIn(page, 'Meena Sharma');
  await page.goto('/parent#health');
  await page.getByLabel('Upper').fill('138');
  await page.getByLabel('Lower').fill('86');
  await page.getByRole('button', { name: 'Save reading' }).click();
  await expect(page.getByText(/Saved\. Your family can see it/)).toBeVisible();

  await signIn(page, 'Anika Sharma');
  await page.goto('/dashboard#health');
  await expect(page.getByRole('heading', { name: 'Health readings' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Blood pressure trend/ })).toBeVisible();
  await page.goto('/dashboard#today');
  await expect(page.getByText(/Active today/).first()).toBeVisible();
});

test('parent display settings: language, contrast and text size', async ({ page }) => {
  await signIn(page, 'Meena Sharma');
  await page.goto('/parent#settings');
  await page.getByRole('radio', { name: 'हिन्दी' }).click();
  await expect(page.getByRole('heading', { name: 'दिखावट और भाषा' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');

  await page.getByRole('switch', { name: /ज़्यादा साफ़ रंग/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');

  await page.locator('#text-size').fill('1.3');
  const scale = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--dor-scale').trim());
  expect(Number(scale)).toBeCloseTo(1.3, 2);

  // back to defaults for the other specs
  await page.getByRole('switch', { name: /ज़्यादा साफ़ रंग/ }).click();
  await page.locator('#text-size').fill('1');
  await page.getByRole('radio', { name: 'English' }).click();
  await expect(page.getByRole('heading', { name: 'Display & language' })).toBeVisible();
});

test('child asks the vault and reviews what a prescription changes', async ({ page }) => {
  await signIn(page, 'Anika Sharma');
  await page.goto('/dashboard#documents');
  await page.getByLabel('Ask a question about the documents').fill('What dose of metformin was prescribed?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText(/Metformin 500mg/).first()).toBeVisible();

  await page.getByLabel('Ask a question about the documents').fill('Is she on rosuvastatin?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText(/couldn't find Rosuvastatin/i)).toBeVisible();

  await page.getByRole('button', { name: /Compare with current medicines/ }).first().click();
  const sheet = page.getByRole('dialog', { name: 'What this prescription changes' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(/Continue as before|Continue, with a change|Start/).first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Not now' }).click();
});

test('child orders a refill pre-filled from low stock', async ({ page }) => {
  await signIn(page, 'Anika Sharma');
  await page.goto('/dashboard#medicines');
  await page.getByRole('button', { name: 'Order refill' }).click();
  const sheet = page.getByRole('dialog', { name: 'Order a refill' });
  await expect(sheet.getByText(/Prescription attached/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByText(/Refill ordered/)).toBeVisible();
});

test('opening notifications clears the unread badge', async ({ page }) => {
  await signIn(page, 'Anika Sharma');
  const bell = page.getByRole('banner').getByRole('button', { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName(/unread/); // earlier specs left new notifications for Anika
  await bell.click();
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await expect(bell).toHaveAccessibleName('Notifications');
  // the items that were new stay highlighted while the inbox is open
  await expect(page.getByLabel('New').first()).toBeVisible();
});

test('timeline loads older events without duplicates', async ({ page }) => {
  await signIn(page, 'Anika Sharma');
  const { token, familyId } = await page.evaluate(() => ({ token: localStorage.getItem('token'), familyId: JSON.parse(localStorage.getItem('user') || '{}').family_id }));
  const API = process.env.E2E_API_URL || 'http://localhost:8000';
  for (let i = 1; i <= 35; i++) {
    await page.request.post(`${API}/family/${familyId}/timeline`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { event_type: 'MESSAGE', title: `Paging check ${i}`, severity: 'INFO' },
    });
  }
  await page.goto('/dashboard#timeline');
  const items = page.locator('main ol > li');
  await expect(items.first()).toBeVisible();
  const before = await items.count();
  expect(before).toBe(30);
  await page.getByRole('button', { name: 'Load older events' }).click();
  await expect.poll(async () => items.count()).toBeGreaterThan(before);
  const titles = await page.locator('main ol > li p.font-semibold').allInnerTexts();
  const paging = titles.filter((t) => t.startsWith('Paging check'));
  expect(new Set(paging).size).toBe(paging.length); // no duplicates across pages
  expect(paging.length).toBe(35);
});
