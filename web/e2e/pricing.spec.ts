import { expect, test } from '@playwright/test';

for (const lang of ['', 'de/', 'fr/', 'it/', 'pt/', 'es/']) {
  test('EUR offers in /' + lang, async ({ page }) => {
    await page.goto('/' + lang);
    const grid = page.locator('#audience');
    await expect(grid.locator('.price-card')).toHaveCount(3);
    for (const [i, plan] of ['Personal', 'Pro', 'Business'].entries()) {
      const card = grid.locator('.price-card').nth(i);
      await expect(card.getByRole('heading')).toHaveText(plan);
      await expect(card.locator('.price-amt')).toContainText(['29', '39', '55'][i]);
      await expect(card).toContainText(['290', '390', '550'][i]);
    }
    await expect(grid.locator('a[href="/' + lang + 'trust"]')).toBeVisible();
    await page.setViewportSize({ width: 320, height: 760 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBe(true);
    await expect(grid).not.toContainText(/CHF|Unlimited/);
  });
}
