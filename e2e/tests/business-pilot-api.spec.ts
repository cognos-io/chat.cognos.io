import { expect, test } from '@playwright/test';

import { provisionApiUser } from './api-helpers';
import { inviteBusinessPilot } from './persona-helpers';

test('Business pilot requires an invitation and never discounts annual or extra Seats', async () => {
  const { api } = await provisionApiUser();
  try {
    const { id } = await (
      await api.post('/api/v1/orgs', { data: { name: 'Pilot AG' } })
    ).json();
    const path = '/api/v1/orgs/' + id + '/billing/';
    const data = {
      name: 'Buyer',
      street: 'Test 1',
      country: 'DEU',
      city: 'Berlin',
      postal_code: '10115',
      interval: 'monthly',
      seats: 3,
      plan: 'business',
      pilot: true,
    };
    const quote = (overrides = {}) =>
      api.post(path + 'quote', { data: { ...data, ...overrides } });
    expect((await quote()).status()).toBe(409);
    expect(
      (
        await api.post('/api/collections/business_pilots/records', {
          data: { organisation: id },
        })
      ).status(),
    ).toBe(403);
    await inviteBusinessPilot(id);
    expect((await quote({ interval: 'annual' })).status()).toBe(400);
    expect((await quote({ seats: 4 })).status()).toBe(400);
    expect((await (await quote({ pilot: false })).json()).net).toBe(16500);
    const q = await (await quote()).json();
    expect(q).toMatchObject({ net: 11550, pilot: { seats: 3, standard_cents: 5500 } });
    expect(q.gross).toBe(q.net + q.tax);
    expect(JSON.stringify(q)).not.toContain('test-' + id);
    const first = await (await quote({ seats: 2 })).json();
    const checkout = await api.post(path + 'checkout', {
      data: { quote_id: first.id, consent: true },
    });
    expect(checkout.status()).toBe(200);
    const url = new URL((await checkout.json()).checkout_url);
    const payment = url.pathname.split('/').pop()!;
    expect((await (await api.get(path + 'invoices')).json()).reset).toBe(0);
    expect(url.origin).toBe(process.env.E2E_AI_MOCK_URL ?? 'http://127.0.0.1:18085');
    expect((await api.post(url.toString(), { maxRedirects: 0 })).status()).toBe(303);
    for (let i = 0; i < 2; i++) {
      expect(
        (await api.post('/webhooks/mollie', { form: { id: payment } })).status(),
      ).toBe(200);
    }
    const history = await (await api.get(path + 'invoices')).json();
    expect(history).toMatchObject({ seats: 2, cap_cents: 0, pilot: { month: 1 } });
    expect(history.invoices).toHaveLength(1);
    expect(await (await api.get(path.slice(0, -1))).json()).toMatchObject({
      monthly_cents: 7700,
      allowance_cents: 4000,
    });
    expect((await quote()).status()).toBe(409);
    expect((await quote({ pilot: false, seats: 4 })).status()).toBe(409);
    const upgrade = await (await quote({ pilot: false })).json();
    expect(upgrade.net).toBe(3850);
    expect(upgrade.pilot.end).toBe(history.pilot.end);
    expect(
      (
        await api.post(path + 'pilot-renewal', { data: { seats: 4, consent: true } })
      ).ok(),
    ).toBe(false);
  } finally {
    await api.dispose();
  }
});
