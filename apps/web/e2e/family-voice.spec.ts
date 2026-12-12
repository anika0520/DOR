import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

test('child records a consented voice phrase; parent assigns it to medicine reminders', async ({ browser }) => {
  const childCtx = await browser.newContext();
  const child = await childCtx.newPage();
  await signIn(child, 'Rohan Sharma');
  await child.goto('/dashboard#voice');

  await expect(child.getByText(/Let your voice remind them|Your voice/).first()).toBeVisible();
  const create = child.getByRole('button', { name: 'Create my voice profile' });
  if (await create.isVisible()) {
    await child.getByLabel("Name they'll see").fill('Rohan (son)');
    await child.getByLabel('What you call them').fill('Mummy');
    await expect(create).toBeDisabled(); // explicit consent required
    await child.getByText('This is my own voice and I agree').click();
    await create.click();
    await expect(child.getByText('Your voice profile is ready')).toBeVisible();
  }

  const medRow = child.locator('li', { hasText: 'Medicine reminders' }).first();
  await medRow.getByRole('button', { name: /^(Record|Re-record)$/ }).click();
  await child.waitForTimeout(1500); // fake microphone
  await medRow.getByRole('button', { name: /Stop/ }).click();
  await medRow.getByRole('button', { name: 'Save phrase' }).click();
  await expect(child.getByText('Medicine reminders: your phrase is saved.')).toBeVisible();
  await expect(medRow.getByText('Recorded')).toBeVisible();

  const parentCtx = await browser.newContext();
  const parent = await parentCtx.newPage();
  await signIn(parent, 'Meena Sharma');
  await parent.goto('/parent#voice');
  await expect(parent.getByText('Rohan (son)').first()).toBeVisible();
  await parent.locator('li', { hasText: 'Medicine reminders' }).getByLabel('Voice').selectOption({ label: 'Rohan (son)' });
  await parent.getByRole('button', { name: 'Save changes' }).click();
  await expect(parent.getByText('Saved. Your phone will update its reminders.')).toBeVisible();
  await expect(parent.getByText(/Rohan \(son\)'s voice · details by phone voice/).first()).toBeVisible();

  // Withdrawing consent erases the voice; the parent's reminders fall back to the standard alarm.
  await child.reload();
  await child.getByRole('button', { name: /Withdraw consent/ }).click();
  await child.getByRole('button', { name: /Withdraw & delete everything/ }).click();
  await expect(child.getByText(/Every recording of your voice has been deleted/)).toBeVisible();
  await parent.reload();
  await expect(parent.getByRole('heading', { name: 'Family voices' })).toBeVisible();
  await expect(parent.getByText('Rohan (son)')).toHaveCount(0);
  await childCtx.close();
  await parentCtx.close();
});
