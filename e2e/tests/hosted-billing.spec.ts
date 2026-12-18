import { expect, test } from '@playwright/test';

import { makeTestAccount } from './fixtures';
import {
  acknowledgeAccountKey,
  copyAccountKey,
  createEncryptedBackup,
  expectAccountKeyDialogForNewUser,
  fillRegisterForm,
  gotoRegister,
  submitRegister,
} from './helpers';
import { provisionUnlockedAccount } from './persona-helpers';

test('the cap and its effect on tools are visible before choosing a plan', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await provisionUnlockedAccount(page);
  await page.goto('/pricing');
  const cap = page.getByText('Set a €0 cap in Billing to avoid extra usage charges.');
  const tools = page.getByText('Any cap disables web search and image generation.');
  for (const interval of ['Monthly', 'Yearly']) {
    if (interval === 'Yearly') {
      await page.getByRole('button', { name: /Yearly/ }).click();
    }
    await expect(cap).toBeInViewport({ ratio: 1 });
    await expect(tools).toBeInViewport({ ratio: 1 });
  }
});

test('return from hosted checkout waits for verified payment and shows the invoice', async ({
  page,
}) => {
  await provisionUnlockedAccount(page);
  await page.goto('/pricing');
  await page.getByRole('button', { name: 'Monthly', exact: true }).click();
  await page.getByRole('button', { name: 'Choose Personal' }).click();
  for (const [label, value] of Object.entries({
    'Billing name': 'Test buyer',
    Street: 'Test 1',
    'Town or city': 'Berlin',
    Postcode: '10115',
  }))
    await page.getByLabel(label).fill(value);
  await page.getByLabel('Country').selectOption('DEU');
  await page.getByRole('button', { name: 'Calculate tax' }).click();
  await expect(page.getByText(/€34.51/)).toBeVisible();
  await page.getByRole('checkbox', { name: /including any deferred usage/ }).check();
  await page.getByRole('button', { name: 'Continue to Mollie' }).click();
  await page.waitForURL('**/pay/tr_*');
  await page.getByRole('button', { name: 'Pay with test card' }).click();
  await page.waitForURL('**/account/billing?payment=pending');
  // No webhook is reachable on loopback. The scheduler must verify the payment.
  await expect(
    page.getByRole('heading', { name: 'Personal €29 / month', exact: true }),
  ).toBeVisible({
    timeout: 25000,
  });
  await expect(page.getByText('€29 / month').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Download TEST-/ })).toBeVisible();
  const input = page.getByLabel('Monthly cap on extra usage (EUR)');
  await input.fill('0');
  await page.getByRole('button', { name: 'Save cap' }).click();
  await expect(page.getByText(/Monthly extras capped at/)).toBeVisible();
  await page.reload();
  await expect(input).toHaveValue('0');
  await page.getByRole('button', { name: 'Remove cap' }).click();
  await expect(page.getByText('Extra usage is billed without a cap.')).toBeVisible();
  await page.getByRole('button', { name: 'Stop renewal' }).click();
  await expect(page.getByRole('button', { name: 'Resume renewal' })).toBeVisible();
});

test('carried usage is separate from payment recovery and the monthly cap', async ({
  page,
}) => {
  await provisionUnlockedAccount(page);
  await page.route('**/api/v1/billing/invoices', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        plan: 'pro',
        interval: 'annual',
        deferred_cents: 137,
        renewal: 1893456000,
        reset: 1877558400,
        cap_cents: 0,
      },
    });
  });
  await page.goto('/account/billing');
  await expect(page.getByText(/€1.37 in earlier extra usage/)).toBeVisible();
  await expect(page.getByLabel('Monthly cap on extra usage (EUR)')).toHaveValue('0');
});

test('a declined checkout returns to an accessible retry without a webhook', async ({
  page,
}) => {
  await provisionUnlockedAccount(page);
  await page.goto('/pricing');
  await page.getByRole('button', { name: 'Monthly', exact: true }).click();
  await page.getByRole('button', { name: 'Choose Personal' }).click();
  for (const [label, value] of Object.entries({
    'Billing name': 'Test buyer',
    Street: 'Test 1',
    'Town or city': 'Berlin',
    Postcode: '10115',
  }))
    await page.getByLabel(label).fill(value);
  await page.getByLabel('Country').selectOption('DEU');
  await page.getByRole('button', { name: 'Calculate tax' }).click();
  await page.getByRole('checkbox', { name: /including any deferred usage/ }).check();
  await page.getByRole('button', { name: 'Continue to Mollie' }).click();
  await page.getByRole('button', { name: 'Decline' }).click();
  await expect(
    page.getByText('Payment was not completed. You can try again.'),
  ).toBeFocused({ timeout: 20000 });
  await expect(page.getByRole('link', { name: 'Try checkout again' })).toHaveAttribute(
    'href',
    '/pricing',
  );
  await expect(page.getByRole('button', { name: /Download TEST-/ })).toHaveCount(0);
});

test('fresh signup reaches checkout without SMTP or an admin session', async ({
  page,
}) => {
  await gotoRegister(page);
  await fillRegisterForm(page, makeTestAccount());
  await submitRegister(page);
  await expectAccountKeyDialogForNewUser(page);
  await copyAccountKey(page);
  await acknowledgeAccountKey(page);
  await createEncryptedBackup(page);
  await page.goto('/pricing');
  await page.getByRole('button', { name: 'Monthly', exact: true }).click();
  await page.getByRole('button', { name: 'Choose Personal' }).click();
  await expect(page.getByLabel('Billing name')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Calculate tax' })).toBeVisible();
});

test('prepaid recovery hides the editable cap until settlement', async ({ page }) => {
  await provisionUnlockedAccount(page);
  await page.route('**/api/v1/billing/invoices', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        plan: 'pro',
        interval: 'annual',
        renewal: 1893456000,
        reset: 1877558400,
        outstanding: 800,
        prepaid_only: true,
      },
    });
  });
  await page.goto('/account/billing');
  await expect(page.getByText(/You can use your prepaid allowance/)).toBeVisible();
  await expect(page.getByLabel('Monthly cap on extra usage (EUR)')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Stop renewal' })).toBeEnabled();
});

test('compare monthly task estimates without changing a plan', async ({ page }) => {
  await provisionUnlockedAccount(page);
  await page.goto('/pricing');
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
