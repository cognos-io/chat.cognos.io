import { Page, expect, test } from '@playwright/test';

import {
  VaultFixture,
  buildVaultFixture,
  seedAuthenticatedUnlockState,
} from './fixtures';

const API = 'http://localhost:8090';

const seedAuth = async (page: Page, userFixture: VaultFixture): Promise<void> => {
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
  // Default: no card / no invoices. Tests that need them override this route.
  await page.route(`${API}/api/v1/billing/invoices`, async (route) => {
    await route.fulfill({ json: { card: null, invoices: [] } });
  });
};

const usageJson = {
  period_start: '2026-06-01T00:00:00Z',
  message_count: 42,
  by_model: [{ model_id: 'eu-model', count: 42, cost_eur: 6.8 }],
};

test('active Pro dashboard shows plan, renewal, usage and the settings nav', async ({
  page,
}) => {
  const userFixture = buildVaultFixture('user_dash', 'dash@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: {
        plan_type: 'pro',
        status: 'active',
        interval: 'monthly',
        balance_eur: 0,
        trial_seed_eur: 0,
        cycle_end_at: '2026-07-01T00:00:00Z',
        cancel_at_period_end: false,
      },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({ json: usageJson });
  });

  await page.goto('/account/billing');

  // Settings nav present (the always-on sections; unbuilt ones are behind
  // feature flags and hidden by default).
  await expect(page.getByRole('link', { name: 'Plan & billing' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Account', exact: true })).toBeVisible();

  // Plan card.
  await expect(page.getByRole('heading', { name: 'Plan & billing' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Pro/ })).toBeVisible();
  await expect(page.getByText('€39 / month').first()).toBeVisible();
  await expect(page.getByText('Active', { exact: true })).toBeVisible();
  await expect(page.getByText('Renews', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compare plans' })).toBeVisible();
  await expect(page.getByText('No limit')).toHaveCount(0);
  await expect(page.locator('.pb__usage-total')).toBeVisible();
});

test('annual Pro warns at 80% and resets usage before renewal', async ({ page }) => {
  await seedAuth(page, buildVaultFixture('user_pro_annual', 'annual@example.com'));
  await page.route(`${API}/api/v1/billing`, (r) =>
    r.fulfill({
      json: {
        plan_type: 'pro',
        status: 'active',
        interval: 'annual',
        allowance_cents: 1500,
        reset_at: '2027-02-01T12:00:00Z',
        cycle_end_at: '2028-01-01T12:00:00Z',
      },
    }),
  );
  await page.route(`${API}/api/v1/billing/usage`, (r) =>
    r.fulfill({
      json: {
        ...usageJson,
        amounts: {
          used_cents: 1200,
          remaining_cents: 300,
          allowance_cents: 1500,
          excess_cents: 0,
        },
      },
    }),
  );
  await page.goto('/account/billing');
  await expect(page.getByText(/used 80% of your monthly allowance/)).toBeVisible();
  await expect(page.getByText('Allowance resets on 1 February 2027')).toBeVisible();
  await expect(page.getByText('1 January 2028')).toBeVisible();
});
test('Pro usage headline shows spend in EUR, not a message count', async ({ page }) => {
  const userFixture = buildVaultFixture('user_payg', 'payg@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: {
        plan_type: 'pro',
        status: 'active',
        interval: 'monthly',
        balance_eur: 0,
        trial_seed_eur: 0,
        cycle_end_at: '2026-07-01T00:00:00Z',
        cancel_at_period_end: false,
        allowance_cents: 1500,
      },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({ json: usageJson });
  });

  await page.goto('/account/billing');

  // Billing is token-cost based, so Pro leads with euros (sum of by_model
  // cost_eur = 6.80), not the message count.
  await expect(page.locator('.pb__usage-total')).toHaveText('€6.80');
  await expect(page.getByText(/Used since/)).toBeVisible();
  await expect(page.getByText(/messages since/)).toHaveCount(0);
});

// OP-014: one-per-cycle soft alert when usage reaches the monthly minimum.
test('Pro soft alert shows when over the minimum and dismisses on Got it', async ({
  page,
}) => {
  const userFixture = buildVaultFixture('user_payg_alert', 'paygalert@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: {
        plan_type: 'pro',
        status: 'active',
        interval: 'monthly',
        balance_eur: 0,
        trial_seed_eur: 0,
        cycle_end_at: '2026-07-01T00:00:00Z',
        cancel_at_period_end: false,
        allowance_cents: 1500,
      },
    });
  });

  let softAlertShow = true;
  let ackPosted = false;
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({
      json: {
        period_start: '2026-06-01T00:00:00Z',
        message_count: 12,
        by_model: [{ model_id: 'eu-model', count: 12, cost_eur: 22.4 }],
        payg_soft_alert: {
          show: softAlertShow,
          usage_eur: 22.4,
          min_commit_eur: 15,
          overage_eur: 7.4,
        },
      },
    });
  });
  await page.route(`${API}/api/v1/billing/payg-soft-alert/ack`, async (route) => {
    ackPosted = true;
    softAlertShow = false;
    await route.fulfill({ status: 204, body: '' });
  });

  await page.goto('/account/billing');

  const banner = page.getByTestId('payg-soft-alert');
  await expect(banner).toBeVisible();
  await expect(banner.getByText('Your monthly allowance is used up.')).toBeVisible();
  await expect(banner.getByText(/Includes €15\.00 each month/)).toBeVisible();

  await page.getByRole('button', { name: 'Got it' }).click();
  await expect.poll(() => ackPosted).toBe(true);
  await expect(banner).toHaveCount(0);
});

test('Pro soft alert stays hidden under the monthly minimum (rainy)', async ({
  page,
}) => {
  const userFixture = buildVaultFixture('user_payg_quiet', 'paygquiet@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: {
        plan_type: 'pro',
        status: 'active',
        interval: 'monthly',
        balance_eur: 0,
        trial_seed_eur: 0,
        cycle_end_at: '2026-07-01T00:00:00Z',
        cancel_at_period_end: false,
        allowance_cents: 1500,
      },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({
      json: {
        period_start: '2026-06-01T00:00:00Z',
        message_count: 3,
        by_model: [{ model_id: 'eu-model', count: 3, cost_eur: 6.8 }],
        payg_soft_alert: {
          show: false,
          usage_eur: 6.8,
          min_commit_eur: 15,
          overage_eur: 0,
        },
      },
    });
  });

  await page.goto('/account/billing');
  await expect(page.getByTestId('payg-soft-alert')).toHaveCount(0);
});

test('the refund-window note hides once the refund window has lapsed', async ({
  page,
}) => {
  const userFixture = buildVaultFixture('user_norefund', 'norefund@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: {
        plan_type: 'pro',
        status: 'active',
        interval: 'monthly',
        balance_eur: 0,
        trial_seed_eur: 0,
        cycle_end_at: '2026-07-01T00:00:00Z',
        cancel_at_period_end: false,
        refund_eligible_until_at: '2020-01-01T00:00:00Z', // lapsed
      },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({ json: usageJson });
  });

  await page.goto('/account/billing');

  await expect(page.getByRole('heading', { name: /Pro/ })).toBeVisible();
  await expect(page.getByText('14-day refund window')).toHaveCount(0);
});

test('cancels-soon dashboard shows prepaid access', async ({ page }) => {
  const userFixture = buildVaultFixture('user_cancels', 'cancels@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: {
        plan_type: 'pro',
        status: 'cancels_soon',
        interval: 'monthly',
        balance_eur: 0,
        trial_seed_eur: 0,
        cycle_end_at: '2026-07-01T00:00:00Z',
        cancel_at_period_end: true,
      },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({ json: usageJson });
  });
  await page.route(`${API}/api/v1/billing/resume`, async (route) => {
    await route.fulfill({ json: { status: 'active' } });
  });

  await page.goto('/account/billing');

  await expect(page.getByText('Cancels soon')).toBeVisible();
  await expect(page.getByText('Access until')).toBeVisible();

  await expect(page.getByRole('button', { name: 'Resume plan' })).toHaveCount(0);
});

test('inactive dashboard is read-only and routes to plans', async ({ page }) => {
  const userFixture = buildVaultFixture('user_inact', 'inact@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: {
        plan_type: 'inactive',
        status: 'inactive',
        previous_plan_type: 'pro',
        balance_eur: 0,
        trial_seed_eur: 0,
        cycle_end_at: '2026-05-14T00:00:00Z',
      },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({ json: usageJson });
  });

  await page.goto('/account/billing');

  await expect(page.getByText('Previous plan')).toBeVisible();
  await expect(page.getByText('Read-only')).toBeVisible();
  await expect(page.getByText('Ended')).toBeVisible();

  await page.getByRole('button', { name: 'Choose a plan' }).click();
  await expect(page).toHaveURL(/\/pricing/);
});

test('mobile settings opens the nav via the hamburger drawer', async ({ page }) => {
  const userFixture = buildVaultFixture('user_mobile', 'mobile@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: { plan_type: 'trial', status: 'trial', balance_eur: 1, trial_seed_eur: 2 },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({ json: usageJson });
  });

  await page.setViewportSize({ width: 390, height: 480 });
  await page.goto('/account/billing');

  // The content area must scroll on mobile (regression guard: the height chain
  // used to break, clipping content with no scroll).
  await expect(page.getByRole('heading', { name: 'Plan & billing' })).toBeVisible();
  const scrollable = await page
    .locator('.cog-mobile-shell__main')
    .evaluate((el) => el.scrollHeight > el.clientHeight);
  expect(scrollable).toBe(true);

  // The desktop sidebar is hidden; the nav lives behind the hamburger.
  const hamburger = page.getByRole('button', { name: 'Open navigation' });
  await expect(hamburger).toBeVisible();
  await hamburger.click();

  // The Settings nav is now reachable in the drawer.
  await page.getByRole('link', { name: 'Account', exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
});

test('the settings nav navigates to the Account section', async ({ page }) => {
  const userFixture = buildVaultFixture('user_nav', 'nav@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: { plan_type: 'trial', status: 'trial', balance_eur: 1, trial_seed_eur: 2 },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({ json: usageJson });
  });

  await page.goto('/account/billing');
  await page.getByRole('link', { name: 'Account', exact: true }).click();

  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();
});

test('switch-plan modal marks the current plan and previews annual amounts', async ({
  page,
}) => {
  const userFixture = buildVaultFixture('user_switch', 'switch@example.com');
  await seedAuth(page, userFixture);
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({
      json: {
        plan_type: 'pro',
        status: 'active',
        interval: 'monthly',
        balance_eur: 0,
        trial_seed_eur: 0,
        cycle_end_at: '2026-07-01T00:00:00Z',
        cancel_at_period_end: false,
      },
    });
  });
  await page.route(`${API}/api/v1/billing/usage`, async (route) => {
    await route.fulfill({ json: usageJson });
  });
  let changeBody: { plan?: string } | null = null;
  await page.route(`${API}/api/v1/billing/change-plan`, async (route) => {
    changeBody = route.request().postDataJSON();
    await route.fulfill({ json: { status: 'changed' } });
  });

  await page.goto('/account/billing');
  await page.getByRole('button', { name: 'Compare plans' }).click();

  // Modal opens with both plans + the billing-period toggle.
  await expect(page.getByRole('heading', { name: 'Compare plans' })).toBeVisible();
  await expect(page.getByText('Billing period')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Monthly' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Yearly/ })).toBeVisible();

  await expect(
    page.locator('.spm__plan').filter({ hasText: 'Pro' }).locator('.spm__current'),
  ).toBeVisible();
  await page.getByRole('button', { name: /Yearly/ }).click();
  for (const price of ['€290', '€390', '€550'])
    await expect(page.getByText(price, { exact: true })).toBeVisible();
  expect(changeBody).toBeNull();
});

test('refreshing payment history refreshes plan access after a late settlement', async ({
  page,
}) => {
  await seedAuth(page, buildVaultFixture('user_late', 'late@example.com'));
  let settled = false;
  await page.route(API + '/api/v1/billing', (r) =>
    r.fulfill({
      json: {
        checkout_enabled: true,
        plan_type: settled ? 'pro' : 'trial',
        status: settled ? 'active' : 'trial',
        balance_eur: 0,
        interval: 'monthly',
      },
    }),
  );
  await page.route(API + '/api/v1/billing/usage', (r) =>
    r.fulfill({ json: usageJson }),
  );
  await page.route(API + '/api/v1/billing/invoices', (r) =>
    r.fulfill({ json: { pending: false, invoices: [] } }),
  );
  await page.goto('/account/billing');
  const refresh = page.getByRole('button', { name: 'Refresh payments' });
  await expect(refresh).toBeEnabled();
  settled = true;
  await refresh.click();
  await expect(page.getByRole('heading', { name: /Pro/ })).toBeVisible();
  await expect(page.getByText('€39 / month').first()).toBeVisible();
});

test('a chargeback shows operator review without payment or retry controls', async ({
  page,
}) => {
  await seedAuth(page, buildVaultFixture('user_hold', 'hold@example.com'));
  await page.route(API + '/api/v1/billing', (r) =>
    r.fulfill({
      json: {
        checkout_enabled: true,
        plan_type: 'pro',
        status: 'past_due',
        interval: 'monthly',
      },
    }),
  );
  await page.route(API + '/api/v1/billing/usage', (r) =>
    r.fulfill({ json: usageJson }),
  );
  await page.route(API + '/api/v1/billing/invoices', (r) =>
    r.fulfill({
      json: {
        pending: true,
        review_required: true,
        reset: 1900000000,
        renewal: 1900000000,
        invoices: [],
      },
    }),
  );
  await page.goto('/account/billing?payment=pending');
  await expect(page.getByText(/Your payment needs review/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop renewal' })).toBeDisabled();
  await expect(
    page.getByRole('button', {
      name: /Update card|Pay outstanding balance|Review payment/,
    }),
  ).toHaveCount(0);
  await expect(page.getByText('Waiting for payment confirmation.')).toHaveCount(0);
});

test('a collection pause keeps invoices and cancellation available without a new payment', async ({
  page,
}) => {
  await seedAuth(page, buildVaultFixture('user_pause', 'pause@example.com'));
  await page.route(API + '/api/v1/billing', (r) =>
    r.fulfill({
      json: {
        checkout_enabled: false,
        collection_paused: true,
        plan_type: 'pro',
        status: 'active',
        interval: 'monthly',
      },
    }),
  );
  await page.route(API + '/api/v1/billing/usage', (r) =>
    r.fulfill({ json: usageJson }),
  );
  await page.route(API + '/api/v1/billing/invoices', (r) =>
    r.fulfill({
      json: {
        collection_paused: true,
        renewal: 1900000000,
        reset: 1900000000,
        repair: true,
        invoices: [{ id: 'inv', kind: 'INVOICE', number: 'TEST-101', gross: 3900 }],
      },
    }),
  );
  await page.goto('/account/billing');
  await expect(page.getByText(/New payments are temporarily paused/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Download TEST-101/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Stop renewal' })).toBeEnabled();
  await expect(
    page.getByRole('button', {
      name: /Update card|Pay outstanding balance|Calculate tax/,
    }),
  ).toHaveCount(0);
});

test('a cap can forbid extras or be cleared and an annual downgrade can be undone', async ({
  page,
}) => {
  await seedAuth(page, buildVaultFixture('user_controls', 'controls@example.com'));
  await page.route(API + '/api/v1/billing', (r) =>
    r.fulfill({
      json: {
        checkout_enabled: true,
        plan_type: 'pro',
        status: 'active',
        interval: 'annual',
      },
    }),
  );
  await page.route(API + '/api/v1/billing/usage', (r) =>
    r.fulfill({ json: usageJson }),
  );
  const eligible = { projects: ['A', 'B', 'C', 'D'], personas: [] };
  let cap: number | null = null;
  let change: typeof eligible | null = null;
  await page.route(API + '/api/v1/billing/invoices', (r) =>
    r.fulfill({
      json: {
        plan: 'pro',
        interval: 'annual',
        reset: 1890000000,
        renewal: 1900000000,
        cap_cents: cap,
        downgrade: change,
        eligible,
        invoices: [],
      },
    }),
  );
  await page.route(API + '/api/v1/billing/cap', (r) => {
    cap = r.request().postDataJSON().cap_cents;
    return r.fulfill({ json: { ok: true } });
  });
  await page.route(API + '/api/v1/billing/downgrade', (r) => {
    const data = r.request().postDataJSON();
    change = data.undo ? null : data;
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto('/account/billing');
  const input = page.getByLabel('Monthly cap on extra usage (EUR)');
  for (const [raw, value] of [
    ['12,75', 1275],
    ['0', 0],
  ] as const) {
    await input.fill(raw);
    await page.getByRole('button', { name: 'Save cap' }).click();
    await expect.poll(() => cap).toBe(value);
    await expect(page.getByRole('button', { name: 'Remove cap' })).toBeEnabled();
  }
  await page.getByRole('button', { name: 'Remove cap' }).click();
  await expect.poll(() => cap).toBeNull();
  await page.getByText('Switch to Personal').click();
  const schedule = page.getByRole('button', { name: 'Schedule downgrade' });
  await expect(schedule).toBeDisabled();
  for (const name of ['A', 'C', 'D'])
    await page.getByRole('checkbox', { name, exact: true }).check();
  await schedule.click();
  await expect.poll(() => change).toEqual({ projects: ['A', 'C', 'D'], personas: [] });
  await page.getByRole('button', { name: 'Keep Pro' }).click();
  await expect.poll(() => change).toBeNull();
});
