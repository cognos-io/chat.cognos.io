import { expect, test } from '@playwright/test';

import {
  apiLogin,
  inviteBusinessPilot,
  provisionUnlockedAccount,
} from './persona-helpers';

test('Owner can review a paid Business pilot before using hosted checkout', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { account } = await provisionUnlockedAccount(page);
  const { api } = await apiLogin(account);
  try {
    const { id } = await (
      await api.post('/api/v1/orgs', { data: { name: 'Pilot AG' } })
    ).json();
    await inviteBusinessPilot(id);
    await page.goto('/account/team');
    await page.getByRole('button', { name: 'Billing & usage' }).click();
    await page.getByRole('checkbox', { name: /Business pilot/ }).check();
    await page.locator('input[name=seats]').fill('3');
    for (const [field, value] of Object.entries({
      name: 'Test buyer',
      street: 'Test 1',
      city: 'Berlin',
      postal_code: '10115',
    }))
      await page.locator('input[name=' + field + ']').fill(value);
    await page.locator('select[name=country]').selectOption('DEU');
    await page.getByRole('button', { name: 'Calculate tax' }).click();
    await expect(page.getByText(/€115.50/).first()).toBeVisible();
    await expect(page.getByText(/€165/).first()).toBeVisible();
    await page.getByRole('checkbox', { name: /authorise/ }).check();
    await page.getByRole('button', { name: 'Continue to Mollie' }).click();
    await page.waitForURL('**/pay/tr_*');
    const payment = new URL(page.url()).pathname.split('/').pop()!;
    await page.getByRole('button', { name: 'Pay with test card' }).click();
    await page.waitForURL('**/account/team?tab=billing&payment=pending');
    expect(
      (await page.request.post('/webhooks/mollie', { form: { id: payment } })).status(),
    ).toBe(200);
    const path = '/api/v1/orgs/' + id + '/billing/';
    expect(await (await api.get(path + 'invoices')).json()).toMatchObject({
      cap_cents: 0,
      seats: 3,
      pilot: { month: 1, renewal_seats: 0 },
    });
    await page.goto('/account/team');
    await page.getByRole('button', { name: 'Billing & usage' }).click();
    await expect(page.getByText(/Business pilot.*1.*3/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Calculate tax' })).toHaveCount(0);
  } finally {
    await api.dispose();
  }
});

test('month four needs fresh consent for the chosen quantity and can be withdrawn', async ({
  page,
}) => {
  const { account } = await provisionUnlockedAccount(page);
  const { api } = await apiLogin(account);
  try {
    const { id } = await (
      await api.post('/api/v1/orgs', { data: { name: 'Pilot AG' } })
    ).json();
    const end = Math.floor(Date.now() / 1000) + 2 * 86400;
    let approved = 0;
    const path = '**/api/v1/orgs/' + id + '/billing/';
    await page.route(path + 'invoices', async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: {
          ...(await response.json()),
          plan: 'business',
          seats: 3,
          reset: end,
          renewal: end,
          pilot: {
            month: 3,
            unit_cents: 3850,
            standard_cents: 5500,
            seats: 3,
            end,
            renewal_seats: approved,
            reminder: approved ? 0 : 3,
          },
        },
      });
    });
    await page.route(path + 'pilot-renewal', async (route) => {
      const data = route.request().postDataJSON();
      if (data.undo) {
        expect(data).toEqual({ end, undo: true });
        approved = 0;
      } else {
        expect(data).toEqual({ seats: 4, standard_cents: 5500, end, consent: true });
        approved = data.seats;
      }
      await route.fulfill({ json: { ok: true } });
    });
    await page.goto('/account/team?tab=billing');
    await expect(page.getByText(/within 3 days/)).toBeVisible();
    await page.getByText('Continue after the pilot').click();
    const submit = page.getByRole('button', { name: 'Confirm monthly renewal' });
    await expect(submit).toBeDisabled();
    await page.getByRole('checkbox', { name: /I approve/ }).check();
    await expect(submit).toBeEnabled();
    await page.getByLabel('Seats from month four').fill('4');
    await expect(
      page.getByRole('checkbox', { name: /I approve.*220/ }),
    ).not.toBeChecked();
    await expect(submit).toBeDisabled();
    await page.getByRole('checkbox', { name: /I approve.*220/ }).check();
    await submit.click();
    await page.getByRole('button', { name: 'Withdraw approval' }).click();
    await expect(page.getByText(/within 3 days/)).toBeVisible();
    expect(approved).toBe(0);
  } finally {
    await api.dispose();
  }
});
