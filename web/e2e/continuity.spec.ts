import { expect, test } from '@playwright/test';

for (const locale of ['', '/de', '/fr', '/it', '/es', '/pt']) {
  test(
    'follow a shared decision through a change of staff ' + (locale || 'en'),
    async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 780 });
      await page.goto(locale + '/business');
      const path = locale + '/business/institutional-knowledge';
      const link = page.locator('main a[href="' + path + '"]');
      await expect(link).toBeVisible({ timeout: 1500 });
      await link.click();
      await expect(page.locator('html')).toHaveAttribute(
        'lang',
        new RegExp('^' + (locale.slice(1) || 'en')),
      );
      const main = page.getByRole('main');
      await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(main.getByRole('figure')).toContainText('500');
      const access = main.locator('details').first();
      await access.locator('summary').press('Enter');
      await expect(access.locator('p').first()).toBeVisible();
      await expect(main.locator('a[href="' + locale + '/business#pilot"]')).toHaveCount(
        2,
      );
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      if (!locale) {
        await expect(access).toContainText('personal chats');
        await expect(access).toContainText('AI provider');
        await expect(
          access.getByRole('link', { name: 'Check a model' }),
        ).toHaveAttribute('href', '/trust');
        await expect(main).toContainText('€38.50');
      }
    },
  );
}
