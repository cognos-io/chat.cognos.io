import { expect, test } from '@playwright/test';

test('check a model from Security and the business introduction', async ({ page }) => {
  for (const [url, section] of [
    ['/#security', '#security'],
    ['/business', 'main header'],
  ]) {
    await page.goto(url);
    const link = page.locator(section).getByRole('link', { name: 'Check a model' });
    await expect(link).toHaveAttribute('href', '/trust', { timeout: 1200 });
    await link.click();
    await expect(page).toHaveURL(/\/trust\/?$/);
  }
});
