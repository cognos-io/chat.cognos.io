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

test('a visitor can check live processing and follow-up scope without signing in', async ({
  page,
}) => {
  await page.goto('/');
  const demo = page.getByRole('group', { name: 'A pricing decision' });
  await expect(demo.getByRole('button', { name: 'The AI’s view' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(demo.getByText(/Just this draft/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Try Cognos' }).first()).toHaveAttribute(
    'href',
    /register/,
  );
  await expect(page.locator('.hero')).toContainText('No card');
});

test('find team access and overage controls before choosing a plan', async ({
  page,
}) => {
  await page.goto('/#audience');
  const section = page.locator('#audience');
  await expect(section).toContainText('€0 cap');
  await expect(section).toContainText('web search and image generation');
  await page.goto('/business');
  await expect(page.getByRole('link', { name: 'Try Cognos' }).first()).toHaveAttribute(
    'href',
    /register/,
  );
  await expect(page.locator('main header')).toContainText('Editors');
  await expect(page.locator('main header')).toContainText('personal chats');
});

test('check file limits, search and history before giving the service a draft', async ({
  page,
}) => {
  await page.goto('/');
  const demo = page.getByRole('group', { name: 'A pricing decision' });
  await expect(demo.getByText(/20.4 months/).filter({ visible: true })).toHaveCount(1);
  await demo.getByRole('button', { name: 'Hide 15%' }).click();
  await expect(demo.getByText(/20.4 months/).filter({ visible: true })).toHaveCount(0);
  await demo.getByRole('button', { name: 'Your saved chat' }).click();
  await expect(demo).toContainText('Temporary chat');
  await page.goto('/trust');
  const scope = page.locator('details').filter({ hasText: 'Files and web search' });
  await scope.locator('summary').press('Enter');
  await expect(scope).toContainText('extracted text');
  await expect(scope).toContainText('scans');
  await expect(scope).toContainText('search provider');
});
