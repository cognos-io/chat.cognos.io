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
  await expect(page.getByText(/unlimited|CHF|pay as you go/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /subscribe|checkout/i })).toHaveCount(
    0,
  );
});
