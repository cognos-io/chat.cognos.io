import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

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
  await expect(account).toContainText('Settings');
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

for (const theme of ['Light', 'Dark']) {
  test('Keyboard shortcuts are readable in ' + theme, async ({ page }) => {
    await provisionUnlockedAccount(page);
    await page.getByRole('link', { name: 'Account & billing' }).click();
    await page.getByRole('button', { name: theme, exact: true }).click();
    await page.setViewportSize({ width: 720, height: 480 });
    await expect(page.locator('cog-mobile-shell')).toBeVisible();
    await page.getByRole('button', { name: 'Open navigation' }).press('Enter');
    await page.getByRole('link', { name: 'Back to chats' }).press('Enter');
    await expect(composer(page)).toBeVisible();
    for (const name of ['Skip to main content', 'Skip to message box']) {
      const link = page.getByRole('link', { name });
      await expect(link).toBeFocused();
      const ratio = await link.evaluate((el) => {
        const l = (s: string) =>
          s
            .match(/\d+/g)!
            .slice(0, 3)
            .map(Number)
            .reduce((sum, v, i) => {
              const c = v / 255;
              return (
                sum +
                [0.2126, 0.7152, 0.0722][i] *
                  (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
              );
            }, 0);
        const { color, backgroundColor } = getComputedStyle(el);
        const [a, b] = [l(color), l(backgroundColor)].sort((x, y) => x - y);
        return (b + 0.05) / (a + 0.05);
      });
      expect(ratio).toBeGreaterThanOrEqual(4.5);
      await page.keyboard.press('Tab');
    }
  });
}

test('Deleting a different chat keeps the current draft', async ({ page }) => {
  await provisionUnlockedAccount(page);
  const box = composer(page);
  for (const message of ['Client A17', 'Client B24']) {
    await box.fill(message);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Mocked assistant reply')).toBeVisible();
    if (message === 'Client A17')
      await page.getByRole('button', { name: 'New chat', exact: true }).click();
  }
  const current = page.url();
  await box.fill('B24 follow-up');
  const menus = page.getByRole('button', { name: 'Open conversation menu' });
  await expect(menus).toHaveCount(2);
  for (const other of [true, false]) {
    await menus.last().click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete chat', exact: true }).click();
    await expect(menus).toHaveCount(other ? 1 : 0);
    if (other) {
      await expect(page).toHaveURL(current);
      await expect(box).toHaveValue('B24 follow-up');
    } else await expect(page).toHaveURL(/\/$/);
  }
});

test('keyboard rename and two-turn export at 720px', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await provisionUnlockedAccount(page);
  const box = composer(page);
  for (const [i, text] of ['Private note A17', 'Follow up B24'].entries()) {
    await box.fill(text);
    await box.press('Enter');
    await expect(box).toHaveValue(text + '\n');
    const shortcut = page.getByText(/(Ctrl|⌘) \+ Enter to send/);
    await expect(shortcut).toBeVisible();
    await box.press(
      (await shortcut.textContent())?.includes('⌘') ? 'Meta+Enter' : 'Control+Enter',
    );
    await expect(page.getByText('Mocked assistant reply')).toHaveCount(i + 1);
  }
  const menu = page.getByRole('button', { name: 'Conversation menu', exact: true });
  await menu.press('ArrowDown');
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await menu.press('Enter');
  await page.getByRole('menuitem', { name: 'Rename' }).press('Enter');
  const title = page.locator('#conversation-title');
  await expect(title).toBeFocused();
  expect(
    await title.evaluate(
      (el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!,
    ),
  ).toBe((await title.inputValue()).length);
  await title.fill('Updated notes');
  await title.press('Enter');
  await expect(menu).toBeFocused();
  await menu.press('Enter');
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export entire chat' }).press('Enter');
  const json = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(json.conversations).toHaveLength(1);
  expect(
    json.conversations[0].messages.map((v: { content: string }) => v.content),
  ).toEqual([
    'Private note A17',
    'Mocked assistant reply',
    'Follow up B24',
    'Mocked assistant reply',
  ]);
  await page
    .locator('cog-assistant-message')
    .last()
    .getByRole('button', { name: 'Reply actions', exact: true })
    .press('Enter');
  await page.getByText('Download reply', { exact: true }).press('Enter');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Markdown (.md)' }).press('Enter');
  const file = await download;
  expect(file.suggestedFilename()).toBe('Document.md');
  expect((await readFile(await file.path(), 'utf8')).trim()).toBe(
    'Mocked assistant reply',
  );
});
