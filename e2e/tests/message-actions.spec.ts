import { expect, test } from '@playwright/test';

import { composer, provisionUnlockedAccount } from './persona-helpers';

test.beforeEach(async ({ page }) => {
  await provisionUnlockedAccount(page);
  await composer(page).fill('Help with the invoice');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Mocked assistant reply', { exact: true })).toBeVisible();
});
test('desktop actions follow hover and keyboard focus without shifting the conversation', async ({
  page,
}) => {
  for (const [selector, label] of [
    ['cog-user-message', 'Sent message info'],
    ['cog-assistant-message', 'Reply info'],
  ]) {
    const turn = page.locator(selector),
      info = turn.getByRole('button', { name: label });
    const visible = () =>
      info.evaluate((el) => el.checkVisibility({ checkOpacity: true }));
    await page.mouse.move(1, 1);
    await expect.poll(visible, { timeout: 1500 }).toBe(false);
    const before = await turn.boundingBox();
    await turn.hover();
    await expect.poll(visible).toBe(true);
    expect(await turn.boundingBox()).toEqual(before);
    await page.mouse.move(1, 1);
    await info.focus();
    await expect.poll(visible).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: label })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(info).toBeFocused();
    await composer(page).focus();
  }
});

test.describe('touch actions', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('a press opens actions for just that message, but taps and drags leave the chat alone', async ({
    page,
  }) => {
    const touch = await page.context().newCDPSession(page);
    const press = async (type: 'touchStart' | 'touchEnd' | 'touchMove', x = 0, y = 0) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
    for (const [text, title, info] of [
      ['Help with the invoice', 'Message actions', 'Sent message info'],
      ['Mocked assistant reply', 'Reply actions', 'Reply info'],
    ]) {
      const target = page.getByText(text, { exact: true });
      await target.tap();
      const box = await target.boundingBox();
      if (!box) throw Error('Message is missing');
      await press('touchStart', box.x + 10, box.y + 8);
      await press('touchMove', box.x + 10, box.y - 36);
      await press('touchEnd');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const current = await target.boundingBox();
      if (!current) throw Error('Message is missing');
      await press('touchStart', current.x + 10, current.y + 8);
      const sheet = page.getByRole('dialog', { name: title });
      await expect(sheet).toBeVisible({ timeout: 2000 });
      await press('touchEnd');
      await sheet.getByRole('button', { name: info }).tap();
      await expect(page.getByRole('dialog', { name: info })).toContainText(text);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  });
});
