import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('a visitor can start from the first screen of each marketing entry page', async ({
  page,
}) => {
  for (const path of [
    '/',
    '/business',
    '/encrypted-ai-chat',
    '/multiple-ai-models',
    '/compare/chatgpt',
    '/compare/claude',
    '/compare/gemini',
    '/business/institutional-knowledge',
    '/business/supplier-quote-negotiation',
    '/business/translate-customer-emails',
    '/business/shift-handovers',
  ]) {
    await page.goto(path);
    const main = page.getByRole('main');
    const header = main.locator('header').first();
    const name =
      path === '/business'
        ? 'Set up your team'
        : path.endsWith('institutional-knowledge')
          ? 'See the Business pilot'
          : 'Create an account';
    const action = header.getByRole('link', { name, exact: true });
    await expect.soft(action, path).toBeInViewport({ ratio: 1, timeout: 800 });
    if (path.startsWith('/business/')) {
      await expect.soft(header.getByRole('figure'), path).toBeInViewport();
      await expect
        .soft(main.getByRole('link', { name, exact: true }), path)
        .toHaveCount(2);
    }
  }
});

test('read provider and pricing answers on the campaign page without losing the request', async ({
  page,
}) => {
  await page.goto('/business/supplier-quote-negotiation');
  await page
    .getByText('Who processes my request?', { exact: true })
    .press('Enter', { timeout: 1400 });
  await expect(
    page.getByRole('main').getByRole('link', { name: 'Trust and privacy' }),
  ).toHaveAttribute('href', '/trust');
  await page.getByText('What does it cost?', { exact: true }).press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Business', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Target margin 18%')).toBeVisible();
});

test('the team enquiry starts with work email and explains the draft', async ({
  page,
}) => {
  await page.goto('/business');
  const form = page.locator('main form');
  await expect(form.locator('input').first()).toHaveAttribute('type', 'email', {
    timeout: 1200,
  });
  await expect(form.getByRole('button', { name: 'Open email draft' })).toBeVisible();
});

test('the home page keeps more examples and security answers within keyboard reach', async ({
  page,
}) => {
  await page.goto('/');
  const extra = page.locator('#redaction details');
  await extra.locator('summary').press('Enter', { timeout: 1200 });
  await expect(extra.getByRole('slider')).toBeVisible();
  const retention = page.locator('#security details').filter({ hasText: 'training' });
  await retention.locator('summary').press('Enter');
  await expect(retention).toContainText('retention');
  await expect(
    page.locator('#cta').getByRole('link', { name: 'Create an account' }),
  ).toHaveAttribute('href', /register/);
});

for (const path of ['/business', '/compare/chatgpt']) {
  test(
    'read the pricing facts and final action accessibly on ' + path,
    async ({ page }) => {
      await page.goto(path);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    },
  );
}
