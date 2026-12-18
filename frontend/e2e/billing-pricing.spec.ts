import { Page, expect, test } from '@playwright/test';

import {
  VaultFixture,
  buildVaultFixture,
  seedAuthenticatedUnlockState,
} from './fixtures';

const API = 'http://localhost:8090';

// Stubs the auth/unlock + preferences calls the app makes on load.
const seedPricingAuth = async (
  page: Page,
  userFixture: VaultFixture,
): Promise<void> => {
  await seedAuthenticatedUnlockState(page, userFixture);
  await page.route(
    (url) => url.pathname === '/api/collections/users/auth-methods',
    (route) =>
      route.fulfill({
        json: { password: { enabled: true, identityFields: ['email'] } },
      }),
  );
  await page.route(`${API}/api/v1/user-key-pair`, async (route) => {
    await route.fulfill({ json: userFixture.userKeyPairRecord });
  });
  await page.route(`${API}/api/v1/vault-session`, async (route) => {
    await route.fulfill({ json: userFixture.vaultSession });
  });
  await page.route(`${API}/api/v1/user-preferences`, async (route) => {
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Not found' }),
    });
  });
};

test('three EUR plans, annual totals and no payment before launch', async ({
  page,
}) => {
  await seedPricingAuth(page, buildVaultFixture('user_pricing', 'pricing@example.com'));
  await page.route(`${API}/api/v1/billing`, (route) =>
    route.fulfill({ json: { plan_type: 'trial', balance_eur: 0, trial_seed_eur: 2 } }),
  );
  await page.goto('/pricing');
  for (const name of ['Personal', 'Pro', 'Business'])
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  for (const price of ['€29', '€39', '€55'])
    await expect(page.getByText(price, { exact: true })).toBeVisible();
  await expect(
    page.getByText('3 personal Projects and 3 custom Personas'),
  ).toBeVisible();
  await expect(
    page.getByText('Project memory and Word, PDF and Excel generation'),
  ).toBeVisible();
  await page.getByRole('button', { name: /Yearly/ }).click();
  for (const price of ['€290', '€390', '€550'])
    await expect(page.getByText(price, { exact: true })).toBeVisible();
  await expect(page.getByText(/When checkout opens, Mollie/)).toBeVisible();
  await expect(page.getByText(/Set a €0 cap/)).toBeVisible();
  await expect(page.getByText(/unlimited|CHF|pay as you go/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /subscribe|checkout/i })).toHaveCount(
    0,
  );
});

test('review annual price and VAT before authorising a card', async ({ page }) => {
  await seedPricingAuth(page, buildVaultFixture('user_quote', 'quote@example.com'));
  await page.route(API + '/api/v1/billing', (r) =>
    r.fulfill({ json: { plan_type: 'trial', balance_eur: 1, checkout_enabled: true } }),
  );
  await page.route(API + '/api/v1/billing/quote', (r) =>
    r.fulfill({
      json: { id: 'q', net: 39000, tax: 7410, gross: 46410, currency: 'EUR' },
    }),
  );
  await page.goto('/pricing');
  await page.getByRole('button', { name: /Yearly/ }).click();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Choose Pro' }).click();
  await expect(page.getByText(/Mollie handles card payments/)).toBeVisible();
  await expect(page.getByText(/Review the total before you pay/)).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Pro', exact: true }).last(),
  ).toBeFocused();
  for (const [label, v] of Object.entries({
    'Billing name': 'Test buyer',
    Street: 'Test 1',
    'Town or city': 'Berlin',
    Postcode: '10115',
  }))
    await page.getByLabel(label).fill(v);
  await page.getByLabel('Country').selectOption('DEU');
  await page.getByRole('button', { name: 'Calculate tax' }).click();
  await expect(page.getByText(/€464.10/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to Mollie' })).toBeDisabled();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  await page.getByRole('checkbox').check();
  await expect(page.getByRole('button', { name: 'Continue to Mollie' })).toBeEnabled();
});
