import { expect, test } from '@playwright/test';

import { composer, provisionUnlockedAccount } from './persona-helpers';

test('Astra returns from Appearance to the same chat and skips to her draft', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await provisionUnlockedAccount(page);
  const box = composer(page);
  await box.fill('Garden invitation');
  await page.getByRole('button', { name: /^send$/i }).press('Enter');
  await expect(page.getByText('Mocked assistant reply')).toBeVisible();
  await expect(page).toHaveURL(/\/c\/[^/]+$/);
  const chat = page.url();
  await box.fill('Please use a warm tone.');
  const account = page.getByRole('link', { name: 'Account & billing' });
  await account.press('Enter');
  await page.getByRole('button', { name: 'Dark', exact: true }).press('Enter');
  await page.getByRole('link', { name: 'Back to chats' }).press('Enter');
  await expect(page).toHaveURL(chat);
  await expect(box).toHaveValue('Please use a warm tone.');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to message box' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(box).toBeFocused();
  await account.press('Enter');
  await expect(page).toHaveURL(/\/account$/);
  await page.goBack();
  await expect(box).toHaveValue('Please use a warm tone.');
  await page.getByRole('button', { name: 'New chat' }).press('Enter');
  await expect(box).toHaveValue('');
  await box.fill('Unsent new chat');
  const dialog = page.waitForEvent('dialog');
  const leaving = account.press('Enter');
  const warning = await dialog;
  expect(warning.message()).toContain('unsent text');
  await warning.dismiss();
  await leaving;
  await expect(box).toHaveValue('Unsent new chat');
  await box.clear();
  await page.getByRole('link', { name: 'Mocked conversation title' }).press('Enter');
  await expect(page).toHaveURL(chat);
  await expect(box).toHaveValue('Please use a warm tone.');
});
