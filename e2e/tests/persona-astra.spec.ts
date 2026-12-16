import { expect, test } from '@playwright/test';

import { composer, provisionUnlockedAccount } from './persona-helpers';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('Astra copies one reply on touch without sharing internal notes', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await provisionUnlockedAccount(page);
  await composer(page).fill('Internal notes: price pending. Draft a customer update.');
  await page.getByRole('button', { name: /^send$/i }).tap();
  const answer = page.locator('cog-assistant-message');
  await expect(answer.getByText('Mocked assistant reply')).toBeVisible();
  const more = answer.getByRole('button', { name: 'Reply actions' });
  const panel = page.getByRole('dialog', { name: 'Reply actions' });
  await expect(more).toBeVisible({ timeout: 3500 });
  await expect(page.getByRole('button', { name: 'Copy reply' })).toBeHidden();
  const rect = await more.boundingBox();
  expect(rect?.width).toBeGreaterThanOrEqual(40);
  expect(rect?.height).toBeGreaterThanOrEqual(40);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await more.tap();
  await panel.getByRole('button', { name: 'Copy reply' }).tap();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('Mocked assistant reply');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await more.tap();
  await expect(
    panel.getByRole('button', { name: 'Regenerate response' }),
  ).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Delete message' })).toBeVisible();
  await panel.getByText('Download reply', { exact: true }).tap();
  await expect(panel.getByRole('button', { name: 'Markdown (.md)' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Conversation menu' }).tap();
  await page.getByRole('menuitem', { name: 'Share entire chat' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Share conversation' });
  await expect(dialog.getByText(/every message, past and future/)).toBeVisible();
  await expect(dialog.getByText(/include the model's reasoning/)).toBeVisible();
  await expect(
    dialog.getByRole('radio', { name: /Hide sensitive values/ }),
  ).toBeChecked();
});
