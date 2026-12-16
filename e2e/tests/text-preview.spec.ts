import { expect, test } from '@playwright/test';

import { composer, provisionUnlockedAccount } from './persona-helpers';

for (const width of [390, 1280]) {
  test(
    'review a text draft and a follow-up locally at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await provisionUnlockedAccount(page);
      const box = composer(page);
      const preview = page.getByRole('button', {
        name: 'What the AI sees',
        exact: true,
      });
      await expect(page.getByText('Redaction on', { exact: true })).toBeVisible({
        timeout: 3000,
      });
      await expect(preview).toBeDisabled();
      for (const [i, email] of ['lea@example.com', 'jo@example.net'].entries()) {
        const draft = 'Ask ' + email + ' about invoice A-17.';
        await box.fill(draft);
        await expect(preview).toBeInViewport();
        await preview.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'What the AI sees' });
        await expect(dialog).toContainText(/Ask \[\[PII_EMAIL_/);
        await expect(dialog).toContainText('invoice A-17');
        await expect(dialog).not.toContainText(email);
        await page.keyboard.press('Escape');
        await expect(preview).toBeFocused();
        await expect(box).toHaveValue(draft);
        await expect(page.getByText('Mocked assistant reply')).toHaveCount(i);
        if (i === 0) {
          await page.getByRole('button', { name: 'Send', exact: true }).click();
          await expect(page.getByText('Mocked assistant reply')).toBeVisible();
        }
      }
    },
  );
}

test('the preview shows unhidden text when detection is off', async ({ page }) => {
  await provisionUnlockedAccount(page);
  await page.goto('/account');
  await page.getByLabel('Detection').selectOption('off');
  await expect(page.getByText(/Redaction is off. New messages/)).toBeVisible();
  await page.goto('/');
  const box = composer(page);
  await expect(page.getByText('Redaction off', { exact: true })).toBeVisible();
  await box.fill('Ask lea@example.com for a reply.');
  await page.getByRole('button', { name: 'What the AI sees' }).click();
  const dialog = page.getByRole('dialog', { name: 'What the AI sees' });
  await expect(dialog).toContainText('lea@example.com');
  await expect(dialog).toContainText('Redaction is off');
});
