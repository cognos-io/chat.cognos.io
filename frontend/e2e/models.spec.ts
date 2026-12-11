import { expect, test } from '@playwright/test';

import { buildVaultFixture, seedAuthenticatedUnlockState } from './fixtures';

test('authenticated user loads models from the backend catalogue', async ({ page }) => {
  const fixture = buildVaultFixture('user_e2e', 'e2e@example.com');

  await seedAuthenticatedUnlockState(page, fixture);

  await page.route('http://localhost:8090/api/v1/user-key-pair', async (route) => {
    await route.fulfill({ json: fixture.userKeyPairRecord });
  });

  await page.route('http://localhost:8090/api/v1/vault-session', async (route) => {
    await route.fulfill({ json: fixture.vaultSession });
  });

  await page.route('http://localhost:8090/api/v1/conversations', async (route) => {
    await route.fulfill({ json: [] });
  });

  await page.route('http://localhost:8090/api/v1/user-preferences', async (route) => {
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Not found' }),
    });
  });

  await page.route('http://localhost:8090/api/v1/models', async (route) => {
    await route.fulfill({
      json: {
        privacy_tier: 'eu',
        preferred_model_id: 'eu-model',
        models: [
          {
            id: 'global-model',
            name: 'Global Model',
            slug: 'global-model',
            provider_id: 'global-provider',
            provider_model_id: 'global-model',
            description: 'Unavailable for this user',
            privacy_tier: 'global',
            tags: [{ title: 'general-purpose' }],
            content_types: ['text'],
            input_context_tokens: 32000,
            pricing: {
              input_usd_per_million_tokens: 1,
              output_usd_per_million_tokens: 2,
            },
            is_eligible: false,
            ineligibility_reason: 'model privacy tier exceeds user privacy tier',
          },
          {
            id: 'eu-model',
            name: 'EU Model',
            slug: 'eu-model',
            provider_id: 'infomaniak',
            provider_model_id: 'eu-model',
            description: 'Eligible model from the backend catalogue',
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
      },
    });
  });

  await page.goto('/');

  await expect(page).toHaveURL(/\/$/);

  const modelTrigger = page.getByRole('button', { name: 'EU Model' });
  await expect(modelTrigger).toBeVisible();

  await modelTrigger.click();

  await expect(page.getByRole('listbox', { name: 'Pick your AI model' })).toBeVisible();
  await expect(page.getByRole('option', { name: /EU Model/ })).toBeEnabled();
  await expect(
    page.getByRole('option', { name: /Global Model.*Needs Global processing/ }),
  ).toBeDisabled();
});
