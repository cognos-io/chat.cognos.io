import { expect, test } from '@playwright/test';

import { composer, provisionUnlockedAccount } from './persona-helpers';

for (const viewport of [
  { width: 390, height: 844 },
  { width: 720, height: 480 },
]) {
  test(
    'read the first reply without dismissing anything at ' + viewport.width + 'px',
    async ({ page }) => {
      await page.setViewportSize(viewport);
      await provisionUnlockedAccount(page);
      const box = composer(page);
      await expect(box).toBeVisible();
      await expect
        .soft(page.getByRole('button', { name: /Saved chat/ }))
        .toBeInViewport({ ratio: 1, timeout: 1500 });
      await expect
        .soft(page.getByText(/Cognos and the AI provider read your message/i))
        .toBeInViewport({ ratio: 1, timeout: 1500 });
      await expect
        .soft(page.getByRole('switch', { name: 'Temporary chat' }))
        .toBeInViewport({ ratio: 1, timeout: 1500 });
      await expect
        .soft(page.getByRole('group', { name: 'Quick persona switch' }))
        .toHaveCount(0, { timeout: 1000 });
      const welcome = page.getByRole('region', {
        name: /What would you like to do first/,
      });
      await expect
        .soft(
          welcome.getByRole('button', {
            name: /draft or improve|think through|plan my next/i,
          }),
        )
        .toHaveCount(1, { timeout: 1000 });
      await box.fill(
        'Prepare a short note to the hiking group about the new meeting point by the clock at the central station at 10 on Saturday morning. Remind everyone to bring water and lunch.',
      );
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByText('Mocked assistant reply')).toBeInViewport({
        ratio: 1,
      });
      await expect(
        page.getByRole('heading', { name: 'Your first week with Cognos' }),
      ).toHaveCount(0);
    },
  );
}
