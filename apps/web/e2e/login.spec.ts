import { test, expect } from '@playwright/test';
import { signInThroughUi as signIn } from './helpers';

test.describe('DOR sign-in and onboarding', () => {
  test('renders the sign-in page with branding and demo accounts', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('दूरियों के पार, अपनों से जुड़ी एक डोर')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sign in to your family' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Anika Sharma/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Meena Sharma/ })).toBeVisible();
  });

  test('rejects an invalid number before calling the API', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Mobile number').fill('123');
    await page.getByRole('button', { name: 'Get OTP' }).click();
    await expect(page.getByText('Please enter a valid mobile number.')).toBeVisible();
  });

  test('child signs in and lands on the Family Pulse dashboard', async ({ page }) => {
    await signIn(page, 'Anika Sharma');
    await expect(page.getByRole('heading', { name: "Today's Family Pulse" })).toBeVisible();
  });

  test('parent signs in and lands on the parent home', async ({ page }) => {
    await signIn(page, 'Meena Sharma');
    await expect(page.getByRole('heading', { name: /Meena ji/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Press for SOS/ })).toBeVisible();
  });

  test('a new member creates a family and gets an invite code', async ({ page }) => {
    const phone = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
    await page.goto('/');
    await page.getByLabel('Mobile number').fill(phone);
    await page.getByRole('button', { name: 'Get OTP' }).click();
    await expect(page.getByLabel('One-time code')).toHaveValue(/\d{6}/);
    await page.getByText("I'm new to DOR").click();
    await page.getByLabel('Your name').fill('Priya Test');
    await page.getByRole('button', { name: /Verify & enter DOR/ }).click();
    await expect(page).toHaveURL(/family\/setup/);
    await page.getByRole('button', { name: /Start a new family/ }).click();
    await page.getByLabel('Family name').fill('Test Family');
    await page.getByRole('button', { name: 'Create family' }).click();
    await expect(page.getByTestId('invite-code')).toHaveText(/DOR-[A-Z0-9]{6}/);
    await page.getByRole('button', { name: /Continue/ }).click();
    await expect(page).toHaveURL(/\/dashboard/);
  });
});
