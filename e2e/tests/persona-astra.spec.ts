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
  const copy = answer.getByRole('button', { name: 'Copy reply' });
  const more = answer.getByRole('button', { name: 'More', exact: true });
  for (const action of [copy, more]) {
    await expect(action).toBeVisible();
    expect(
      await action.evaluate((button) => button.checkVisibility({ checkOpacity: true })),
    ).toBe(true);
    const rect = await action.boundingBox();
    expect(rect?.width).toBeGreaterThanOrEqual(40);
    expect(rect?.height).toBeGreaterThanOrEqual(40);
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await copy.tap();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('Mocked assistant reply');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const remove = answer.getByRole('button', { name: 'Delete message' });
  await expect(remove).toHaveCount(0);
  const target = await more.boundingBox();
  if (!target) throw new Error('More button is missing');
  await page.touchscreen.tap(target.x - 2, target.y + target.height / 2);
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(answer.getByRole('button', { name: 'Regenerate response' })).toBeHidden({
    timeout: 1000,
  });
  await more.tap();
  await expect(
    answer.getByRole('button', { name: 'Regenerate response' }),
  ).toBeVisible();
  await expect(answer.getByRole('button', { name: 'Markdown (.md)' })).toBeVisible();
  await expect(remove).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(remove).toHaveCount(0);
  await page.getByRole('button', { name: 'Conversation menu' }).tap();
  await page.getByRole('menuitem', { name: 'Share entire chat' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Share conversation' });
  await expect(dialog.getByText(/every message, past and future/)).toBeVisible();
  await expect(dialog.getByText(/include the model's reasoning/)).toBeVisible();
  await expect(
    dialog.getByRole('radio', { name: /Hide sensitive values/ }),
  ).toBeChecked();
});
