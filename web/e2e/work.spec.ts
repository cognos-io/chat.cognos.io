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
  await expect(demo.getByText(/Just this draft/)).toBeHidden();
  await demo.getByText('What gets sent and to whom?').press('Enter');
  await expect(demo.getByText(/Just this draft/)).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Create an account' }).first(),
  ).toHaveAttribute('href', /register/);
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
  await expect(
    page.getByRole('link', { name: 'Set up your team' }).first(),
  ).toHaveAttribute('href', /register.*plan=business/);
  await expect(page.locator('main header')).toContainText('Editors');
  await expect(page.locator('main header')).toContainText('personal chats');
});

test('check what a model receives from a PDF or a photo before registering', async ({
  page,
}) => {
  for (const path of ['/#how', '/docs', '/trust', '/docs/attachments']) {
    await page.goto(path);
    const guide = page.locator('details').filter({ hasText: 'PDFs, photos and scans' });
    await expect(guide).toBeVisible({ timeout: 1500 });
    await guide.locator('summary').press('Enter');
    await expect(guide).toContainText('Review');
    await expect(guide).toContainText('original PDF');
    await expect(guide).toContainText('Crop');
  }
});

test('search help matches the per-message setting and distinguishes provider terms', async ({
  page,
}) => {
  await page.goto('/docs/web-search');
  const article = page.getByRole('article');
  await expect(article).not.toContainText(/starts on|providers keep no copy/, {
    timeout: 1200,
  });
  await expect(article).toContainText(/off by default/);
  await expect(article).toContainText(/public facts/);
  await expect(
    article.getByRole('link', { name: 'Trust and privacy' }),
  ).toHaveAttribute('href', '/trust');
});

test('the example result uses only visible numbers, even in the saved view', async ({
  page,
}) => {
  await page.goto('/');
  const demo = page.getByRole('group', { name: 'A pricing decision' });
  const answer = demo.getByText(/20\.4 months/).filter({ visible: true });
  await expect(answer).toBeVisible({ timeout: 1200 });
  await demo.getByRole('button', { name: 'Hide 15%' }).click();
  await expect(answer).toHaveCount(0);
  await demo.getByRole('button', { name: 'Your saved chat' }).click();
  await expect(answer).toHaveCount(0);
  await expect(
    demo.getByText(/cannot calculate/).filter({ visible: true }),
  ).toBeVisible();
  await demo.getByRole('button', { name: 'The AI’s view' }).click();
  await demo.getByRole('button', { name: 'Show 15%' }).click();
  await expect(answer).toBeVisible();
});

test('find the no-history option where saved chats are explained', async ({ page }) => {
  await page.goto('/');
  const demo = page.getByRole('group', { name: 'A pricing decision' });
  await demo.getByRole('button', { name: 'Your saved chat' }).click();
  await expect(demo.getByText(/Temporary chat/)).toBeVisible({ timeout: 1200 });
  await expect(page.locator('#how')).toContainText('Temporary chat');
  await page.goto('/trust');
  await expect(page.getByRole('link', { name: /Web search/i }).first()).toHaveAttribute(
    'href',
    '/docs/web-search',
  );
});

test('match the app review labels and keep the exact codes available', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const demo = page.getByRole('group', { name: 'A pricing decision' });
  await expect(demo.getByText('Email address', { exact: true })).toBeInViewport({
    timeout: 1200,
  });
  await expect(demo.getByRole('button', { name: 'Hide 15%' })).toBeInViewport();
  await demo.getByText('What gets sent and to whom?').click();
  const exact = demo.locator('pre');
  await expect(exact).toContainText('PII_EMAIL_');
  await expect(exact).not.toContainText('lea@example.com');
  await demo.getByRole('button', { name: 'Hide 15%' }).click();
  await expect(exact).toContainText('PII_CUSTOM_');
  await expect(exact).not.toContainText('15%');
  await demo.getByRole('checkbox').uncheck();
  await expect(exact).toContainText('lea@example.com');
  await expect(exact).not.toContainText('PII_');
  await page.goto('/trust');
  await expect(page.locator('main > header .text-page__lead')).toContainText('Germany');
  await expect(page.locator('main > header .text-page__lead')).toContainText(
    'Switzerland',
  );
});

test('compare monthly task estimates without changing a plan', async ({ page }) => {
  await page.goto('/#audience');
  await page.setViewportSize({ width: 390, height: 844 });
  const guide = page
    .locator('details')
    .filter({ hasText: 'How much work is included?' });
  await guide.locator('summary').press('Enter', { timeout: 2500 });
  const cents = guide.getByLabel('Cost of five tasks in cents');
  const seats = guide.getByLabel('Business seats');
  const result = guide.getByRole('status');
  await expect(result).toContainText(/Personal\s*200/);
  await seats.fill('4');
  await cents.fill('50');
  await expect(result).toContainText(/Personal\s*100/);
  await expect(result).toContainText(/Business\s*800/);
  await cents.fill('0');
  await expect(result).toContainText('positive whole numbers');
  await expect(result).not.toContainText('800');
  await cents.fill('50');
  await seats.fill('2.5');
  await expect(result).toContainText('positive whole numbers');
  await seats.fill('2');
  await expect(result).toContainText(/Business\s*400/);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test('measure rework separately from the time needed to cover Business', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/#audience');
  const panel = page.locator('[data-work-value]');
  await expect(panel).toContainText('€200');
  await expect(panel).toContainText('€220');
  await panel.locator('summary').press('Enter');
  await panel.getByLabel('Tasks per month').fill('60');
  await panel.getByLabel('Minutes of rework per task').fill('5');
  await panel.getByLabel('Staff cost per hour').fill('30');
  await panel.getByLabel('Business seats').fill('2');
  const result = panel.getByRole('status');
  await expect(result).toContainText('€150');
  await expect(result).toContainText('€110');
  await expect(result).toContainText(/3 mins? 40 (secs?|s)/);
  await expect(panel.getByRole('link', { name: /OECD/ })).toHaveAttribute(
    'href',
    /oecd.org/,
  );
  await panel.getByLabel('Tasks per month').fill('0');
  await expect(result).not.toContainText('€150');
  await expect(result).toContainText('positive whole numbers');
  await panel.getByLabel('Tasks per month').fill('60');
  await expect(result).toContainText('€150');
  await panel.getByLabel('Tasks per month').fill('1');
  await panel.getByLabel('Business seats').fill('1');
  await expect(result).toContainText('one Business seat');
  await expect(result).toContainText('€2.50');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});
