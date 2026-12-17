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
        .toHaveCount(0);
      await expect
        .soft(page.getByRole('switch', { name: 'Temporary chat' }))
        .toBeInViewport({ ratio: 1, timeout: 1500 });
      await expect
        .soft(page.getByRole('group', { name: 'Quick persona switch' }))
        .toHaveCount(0, { timeout: 1000 });
      const welcome = page.getByRole('region', {
        name: /What would you like to write/,
      });
      await expect
        .soft(
          welcome.getByRole('button', {
            name: /draft an email|think it through|plan my next/i,
          }),
        )
        .toHaveCount(viewport.height > 540 ? 3 : 1, { timeout: 1000 });
      await expect(
        welcome.getByRole('button', { name: /draft an email/i }),
      ).toBeInViewport({ ratio: 1 });
      await welcome.getByRole('button', { name: /draft an email/i }).click();
      await expect(welcome).toBeHidden({ timeout: 1500 });
      await expect(box).toBeFocused();
      await expect(box).toHaveAttribute('placeholder', /Who are you writing to/);
      await expect(
        page.getByRole('button', { name: 'Change suggestion' }),
      ).toBeInViewport();
      await box.fill(
        'Prepare a short note to the hiking group about the new meeting point by the clock at the central station at 10 on Saturday morning. Remind everyone to bring water and lunch.',
      );
      await expect(welcome).toBeHidden();
      await page.getByRole('button', { name: 'Change suggestion' }).click();
      await expect(welcome).toBeVisible();
      await expect(
        welcome.getByRole('button', { name: /plan my next steps/i }),
      ).toBeVisible();
      await expect(box).toHaveValue(/Prepare a short note/);
      await expect(box).toBeFocused();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByText('Mocked assistant reply')).toBeInViewport({
        ratio: 1,
      });
      if (viewport.height === 480) {
        // Simulate late layout of the prompt after the saved pair replaces
        // the streamed turn. No additional message event accompanies this.
        const prompt = page.locator('cog-user-message');
        await prompt.evaluate((el) => {
          el.style.paddingBottom = '180px';
        });
        await expect(page.getByText('Mocked assistant reply')).toBeInViewport({
          ratio: 1,
        });
        // Once the reader scrolls up, a further resize must leave them there.
        const opening = page
          .getByText(/Prepare a short note to the hiking group/)
          .first();
        await opening.scrollIntoViewIfNeeded();
        await expect(opening).toBeInViewport();
        await expect(page.getByText('Mocked assistant reply')).not.toBeInViewport();
        await prompt.evaluate(async (el) => {
          el.style.paddingBottom = '220px';
          await new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          );
        });
        await expect(opening).toBeInViewport();
      }
      await expect(
        page.getByRole('heading', { name: 'Your first week with Cognos' }),
      ).toHaveCount(0);
    },
  );
}

for (const width of [390, 1280]) {
  test(
    'Start reading a long reply at its first sentence at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await provisionUnlockedAccount(page);
      const intro = 'The riverside path is closed this Saturday.';
      const details =
        'Meet us at the station instead. We will take the footbridge, then follow the orchard trail to the lake. Bring water and a packed lunch. If you need a lift back to town, ask Anna before we set off.';
      await composer(page).fill(
        '[echo] ' + intro + '\n\n' + Array(8).fill(details).join('\n\n'),
      );
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      const reply = page.locator('cog-assistant-message');
      await expect(reply.getByText(details, { exact: true })).toHaveCount(8);
      await expect(reply.getByText(intro, { exact: true })).toBeInViewport({
        ratio: 1,
      });
      await page.screenshot({ path: test.info().outputPath('long.png') });
    },
  );
}

for (const width of [390, 1280]) {
  test(
    'try the pricing example without sending or replacing real work at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await provisionUnlockedAccount(page);
      const example = page.getByRole('button', { name: 'Try the pricing example' });
      const box = composer(page);
      await expect(
        page.getByRole('region', { name: /What would you like/ }),
      ).toContainText('Review', { timeout: 1500 });
      await example.click({ timeout: 3000 });
      await expect(box).toHaveValue(/lea@example.com.*15%/);
      await expect(box).toBeFocused();
      await page.getByRole('button', { name: 'Review', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Review before sending' });
      await dialog.getByRole('button', { name: 'Hide 15%' }).click();
      await expect(dialog.getByTestId('draft-text')).not.toContainText('15%');
      await expect(dialog.getByTestId('draft-text')).toContainText('PII_CUSTOM_');
      await page.keyboard.press('Escape');
      await expect(box).toHaveValue(/15%/);
      await box.fill('');
      await page.getByRole('button', { name: 'Draft an email' }).click();
      await box.fill('My own draft');
      await page.getByRole('button', { name: 'Change suggestion' }).click();
      await expect(example).toHaveCount(0);
      await expect(box).toHaveValue('My own draft');
      await expect(page.locator('cog-user-message')).toHaveCount(0);
    },
  );
}
