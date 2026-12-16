import { expect, test } from '@playwright/test';

import { provisionUnlockedAccount } from './persona-helpers';

test('return from hosted checkout waits for verified payment and shows the invoice', async ({
  page,
}) => {
  await provisionUnlockedAccount(page);
  await page.goto('/pricing');
  await page.getByRole('button', { name: 'Choose Personal' }).click();
  for (const [label, value] of Object.entries({
    'Billing name': 'Test buyer',
    'Country code': 'DEU',
    Street: 'Test 1',
    'Town or city': 'Berlin',
    Postcode: '10115',
  }))
    await page.getByLabel(label).fill(value);
  await page.getByRole('button', { name: 'Calculate tax' }).click();
  await expect(page.getByText(/€34.51/)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continue to Mollie' }).click();
  await page.waitForURL('**/pay/tr_*');
  const id = new URL(page.url()).pathname.split('/').pop()!;
  await page.getByRole('button', { name: 'Pay with test card' }).click();
  await page.waitForURL('**/account/billing?payment=pending');
  await expect(page.getByText('Waiting for payment confirmation.')).toBeVisible();
  expect((await page.request.post('/webhooks/mollie', { form: { id } })).status()).toBe(
    200,
  );
  await expect(page.getByRole('heading', { name: /Personal/ })).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByText('€29 / month').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Download TEST-/ })).toBeVisible();
  await page.getByRole('button', { name: 'Stop renewal' }).click();
  await expect(page.getByRole('button', { name: 'Resume renewal' })).toBeVisible();
});
