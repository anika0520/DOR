import { expect, type Page } from '@playwright/test';

const API = process.env.E2E_API_URL || 'http://localhost:8000';
const PHONES = { 'Anika Sharma': '8888888888', 'Meena Sharma': '9999999999', 'Rohan Sharma': '7777777777' } as const;

/**
 * Signs in a seeded demo account. The UI sign-in itself is covered in login.spec.ts; other specs
 * verify the demo OTP directly so they don't trip the per-number OTP issuance limit.
 */
export async function signIn(page: Page, name: keyof typeof PHONES) {
  const res = await page.request.post(`${API}/auth/verify`, { data: { phone: PHONES[name], otp: '123456' } });
  expect(res.ok()).toBeTruthy();
  const user = await res.json();
  await page.goto('/');
  await page.evaluate((u) => {
    localStorage.clear();
    localStorage.setItem('user', JSON.stringify(u));
    localStorage.setItem('token', u.access_token);
    // Meena's account prefers Hindi; specs assert English copy unless they switch language themselves.
    localStorage.setItem('dor-lang', 'en');
  }, user);
  await page.goto(name === 'Meena Sharma' ? '/parent' : '/dashboard');
  await expect(page).toHaveURL(name === 'Meena Sharma' ? /\/parent/ : /\/dashboard/);
}

/** Full UI sign-in through the OTP screens (demo mode shows the code). */
export async function signInThroughUi(page: Page, name: keyof typeof PHONES) {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('dor-lang', 'en'));
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByText('Enter your code')).toBeVisible();
  await expect(page.getByLabel('One-time code')).toHaveValue(/\d{6}/);
  await page.getByRole('button', { name: /Verify & enter DOR/ }).click();
  await expect(page).toHaveURL(name === 'Meena Sharma' ? /\/parent/ : /\/dashboard/);
}
