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

test('try hiding an extra detail and see the limit before signup', async ({ page }) => {
  await page.goto('/');
  const demo = page.getByRole('group', { name: 'A pricing decision' });
  await demo.getByRole('button', { name: 'The AI’s view' }).click();
  await demo.getByRole('button', { name: 'Hide 15%' }).press('Enter');
  await expect(demo).toContainText('PII_CUSTOM_');
  await expect(demo.getByText(/cannot calculate/)).toBeVisible();
  await demo.getByRole('button', { name: 'Your saved chat' }).click();
  await expect(demo).toContainText('15%');
  await expect(demo).not.toContainText('PII_CUSTOM_');
  await demo.getByRole('button', { name: 'The AI’s view' }).click();
  await demo.getByRole('button', { name: 'Show 15%' }).click();
  await expect(demo).not.toContainText('PII_CUSTOM_');
  await expect(demo).toContainText('PII_EMAIL_');
});
