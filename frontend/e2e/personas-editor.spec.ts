import { expect, test } from '@playwright/test';

import { sealPrivate } from '../src/app/crypto/sealed-box';
import { buildVaultFixture, seedAuthenticatedUnlockState } from './fixtures';

const API = 'http://localhost:8090';

const billingResponse = {
  plan_type: 'trial',
  status: 'active',
  balance_eur: 5,
  trial_seed_eur: 5,
};

const modelsResponse = {
  privacy_tier: 'eu',
  preferred_model_id: 'eu-model',
  models: [
    {
      id: 'eu-model',
      name: 'EU Model',
      slug: 'eu-model',
      provider_id: 'infomaniak',
      provider_model_id: 'eu-model',
      description: 'Eligible model',
      privacy_tier: 'eu',
      tags: [{ title: 'switzerland' }],
      content_types: ['text'],
      input_context_tokens: 64000,
      max_output_tokens: 8192,
      pricing: {
        input_usd_per_million_tokens: 1,
        output_usd_per_million_tokens: 2,
      },
      is_eligible: true,
    },
  ],
};

test('creates an encrypted custom persona through the editor', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const userFixture = buildVaultFixture('user_e2e_editor', 'editor@example.com');
  await seedAuthenticatedUnlockState(page, userFixture);

  let createBody: { data?: string } | undefined;

  await page.route(`${API}/api/v1/user-key-pair`, async (route) => {
    await route.fulfill({ json: userFixture.userKeyPairRecord });
  });
  await page.route(`${API}/api/v1/vault-session`, async (route) => {
    await route.fulfill({ json: userFixture.vaultSession });
  });
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({ json: billingResponse });
  });
  await page.route(`${API}/api/v1/models`, async (route) => {
    await route.fulfill({ json: modelsResponse });
  });
  await page.route(`${API}/api/v1/user-preferences`, async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { data: string };
      await route.fulfill({
        status: 201,
        json: { id: 'prefs_editor', data: body.data },
      });
      return;
    }
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Not found' }),
    });
  });
  await page.route(`${API}/api/v1/user-preferences/prefs_editor`, async (route) => {
    const body = route.request().postDataJSON() as { data: string };
    await route.fulfill({ json: { id: 'prefs_editor', data: body.data } });
  });
  await page.route(`${API}/api/v1/projects`, async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route(`${API}/api/v1/conversations`, async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route(`${API}/api/v1/personas`, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    createBody = route.request().postDataJSON() as { data?: string };
    await route.fulfill({
      status: 201,
      json: {
        id: 'pers_editor_1',
        created: '2026-06-16 00:00:00.000Z',
        updated: '2026-06-16 00:00:00.000Z',
        collectionId: 'l9i0pyg6kx2m0t5',
        collectionName: 'personas',
        data: createBody?.data,
        user: userFixture.authState.model.id,
      },
    });
  });

  await page.goto('/personas');
  await expect(
    page.getByRole('heading', { name: 'Personas', exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'New persona' }).first().click();
  await expect(page.getByRole('heading', { name: 'Create your own' })).toBeVisible();

  await page.getByRole('radio', { name: 'pencil' }).click();
  await page.getByRole('radio', { name: 'teal' }).click();
  await page.getByLabel('Name').fill('Private coach');
  await page.getByLabel('Description').fill('Sensitive description');
  await page.getByLabel('Instructions').fill('Sensitive private prompt');
  await page.getByRole('button', { name: 'Save encrypted persona' }).click();

  // The new persona is created, shown on the page (in My personas and, as it
  // was just used, Recently used), and becomes active.
  const newCard = page.locator('.persona-card', { hasText: 'Private coach' }).first();
  await expect(newCard).toBeVisible();
  await expect(newCard.getByRole('button', { name: /Private coach/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // The POST body carries only the opaque ciphertext, never the plaintext.
  expect(createBody?.data).toBeTruthy();
  const serialized = JSON.stringify(createBody);
  expect(serialized).not.toContain('Private coach');
  expect(serialized).not.toContain('Sensitive description');
  expect(serialized).not.toContain('Sensitive private prompt');

  expect(pageErrors).toEqual([]);
});

test('official personas open read-only and can be duplicated to edit', async ({
  page,
}) => {
  const userFixture = buildVaultFixture('user_e2e_dup', 'dup@example.com');
  await seedAuthenticatedUnlockState(page, userFixture);

  await page.route(`${API}/api/v1/user-key-pair`, async (route) => {
    await route.fulfill({ json: userFixture.userKeyPairRecord });
  });
  await page.route(`${API}/api/v1/vault-session`, async (route) => {
    await route.fulfill({ json: userFixture.vaultSession });
  });
  await page.route(`${API}/api/v1/billing`, async (route) => {
    await route.fulfill({ json: billingResponse });
  });
  await page.route(`${API}/api/v1/models`, async (route) => {
    await route.fulfill({ json: modelsResponse });
  });
  await page.route(`${API}/api/v1/user-preferences`, async (route) => {
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Not found' }),
    });
  });
  await page.route(`${API}/api/v1/projects`, async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route(`${API}/api/v1/conversations`, async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route(`${API}/api/v1/personas`, async (route) => {
    await route.fulfill({ json: { items: [] } });
  });

  await page.goto('/personas');

  const directCard = page.locator('.persona-card', { hasText: 'Direct' }).first();
  await directCard.getByRole('button', { name: 'View persona' }).click();

  // Read-only official editor: no Save, but a Duplicate action.
  await expect(page.getByText('official personas can’t be edited')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save encrypted persona' }),
  ).toHaveCount(0);

  await page.getByRole('button', { name: 'Duplicate to edit' }).click();

  // Now editable, pre-filled with a copy name.
  await expect(page.getByRole('heading', { name: 'Create your own' })).toBeVisible();
  await expect(page.getByLabel('Name')).toHaveValue('Direct copy');
  await expect(
    page.getByRole('button', { name: 'Save encrypted persona' }),
  ).toBeEnabled();
});

test('deleting an active Persona unlocks its replacement without reloading', async ({
  page,
}) => {
  const user = buildVaultFixture('user_quota', 'quota@example.com');
  await seedAuthenticatedUnlockState(page, user);
  const records = ['One', 'Two', 'Three', 'Four'].map((name) => ({
    id: 'persona_' + name,
    user: user.authState.model.id,
    data: Buffer.from(
      sealPrivate(
        new TextEncoder().encode(
          JSON.stringify({
            version: '1',
            name: 'Coach ' + name,
            description: 'Test description',
            system_prompt: 'Test instructions',
          }),
        ),
        user.userKeyPair,
        'persona',
      ),
    ).toString('base64'),
  }));
  for (const [endpoint, json] of Object.entries({
    'user-key-pair': user.userKeyPairRecord,
    'vault-session': user.vaultSession,
    billing: { plan_type: 'personal', status: 'active' },
    models: modelsResponse,
    projects: [],
    conversations: [],
  })) {
    await page.route(API + '/api/v1/' + endpoint, (r) => r.fulfill({ json }));
  }
  let removed = false;
  await page.route(API + '/api/v1/personas', (r) =>
    r.fulfill({
      json: {
        items: removed
          ? records.slice(1)
          : records.map((p, i) => ({ ...p, plan_read_only: i === 3 })),
      },
    }),
  );
  await page.route(API + '/api/v1/personas/persona_One', (r) => {
    expect(r.request().method()).toBe('DELETE');
    removed = true;
    return r.fulfill({ status: 204 });
  });
  await page.goto('/personas');
  const first = page.getByRole('article').filter({ hasText: 'Coach One' });
  const next = page.getByRole('article').filter({ hasText: 'Coach Four' }).first();
  const select = next.getByRole('button', { name: /Coach Four/ });
  await expect(select).toBeDisabled();
  await first.getByRole('button', { name: 'Edit persona' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(first).toHaveCount(0);
  await expect(select).toBeEnabled();
  await select.click();
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await next.getByRole('button', { name: 'Edit persona' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Coach Four');
});
