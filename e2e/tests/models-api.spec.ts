import { expect, test } from '@playwright/test';

import { newAnonymousApi, provisionApiUser } from './api-helpers';

interface ModelEntry {
  id: string;
  name: string;
  slug: string;
  provider_id: string;
  provider_name: string;
  no_retention: boolean;
  description: string;
  privacy_tier: string;
  content_types: string[];
  input_context_tokens: number;
  max_output_tokens?: number;
  pricing: {
    input_usd_per_million_tokens: number;
    output_usd_per_million_tokens: number;
  };
  is_eligible: boolean;
  ineligibility_reason?: string;
  // Internal routing fields that MUST NOT appear in the response. Declaring
  // them here is purely a typed assertion against accidental leaks; runtime
  // checks below verify the keys are actually absent.
  provider_model_id?: never;
  base_url?: never;
  api_key?: never;
}

interface ModelsResponse {
  privacy_tier: string;
  preferred_model_id?: string;
  models: ModelEntry[];
}

test.describe('models catalogue API', () => {
  test('unauthenticated callers cannot read the catalogue', async () => {
    const api = await newAnonymousApi();
    try {
      const res = await api.get('/api/v1/models');
      expect(res.status()).toBe(401);
    } finally {
      await api.dispose();
    }
  });

  test('authenticated user receives a typed catalogue with eligibility metadata', async () => {
    const user = await provisionApiUser();
    try {
      const res = await user.api.get('/api/v1/models');
      expect(res.ok(), `models: ${res.status()} ${await res.text()}`).toBe(true);
      const body = (await res.json()) as ModelsResponse;

      // Privacy tier must always be one of the documented values; the
      // backend defaults missing/invalid tiers to a known fallback rather
      // than echoing whatever was on the user row.
      expect(['ch_only', 'eu', 'global']).toContain(body.privacy_tier);

      // The active catalogue is curated and short — at least one approved
      // entry must exist for any tier we support.
      expect(body.models.length).toBeGreaterThan(0);

      expect(body.models.some((model) => model.provider_id === 'mistral-eu')).toBe(
        false,
      );
      expect(
        body.models.find((model) => model.id === 'gemini-3-5-flash'),
      ).toMatchObject({
        provider_name: 'Requesty',
        model_host: 'Google Vertex AI',
        privacy_tier: 'eu',
        no_retention: false,
        verification: { status: 'unknown' },
      });
      for (const model of body.models) {
        // The mock has approved hosts but no account-specific logging attestation.
        expect(model.no_retention).toBe(model.provider_id !== 'requesty');
        // Required, structurally significant fields the frontend depends
        // on for selection + display.
        expect(model.id).toBeTruthy();
        expect(model.name).toBeTruthy();
        expect(model.slug).toBeTruthy();
        expect(model.provider_id).toBeTruthy();
        expect(typeof model.input_context_tokens).toBe('number');
        expect(typeof model.is_eligible).toBe('boolean');
        expect(model.pricing).toBeTruthy();
        expect(typeof model.pricing.input_usd_per_million_tokens).toBe('number');
        expect(typeof model.pricing.output_usd_per_million_tokens).toBe('number');
        expect(Array.isArray(model.content_types)).toBe(true);
      }
    } finally {
      await user.api.dispose();
    }
  });

  test('catalogue response never leaks provider routing fields', async () => {
    // Locks the contract that the public models endpoint never returns
    // provider model IDs, base URLs, or API keys — those are internal
    // routing details that must stay on the server. Treat any future
    // re-leak as a hard regression.
    const user = await provisionApiUser();
    try {
      const res = await user.api.get('/api/v1/models');
      expect(res.ok()).toBe(true);
      const raw = await res.text();

      for (const forbidden of ['provider_model_id', 'base_url', 'api_key']) {
        expect(
          raw.includes(forbidden),
          `models response leaked "${forbidden}": ${raw}`,
        ).toBe(false);
      }
    } finally {
      await user.api.dispose();
    }
  });

  test('a user with no preferred model gets the field omitted, not nulled', async () => {
    // Fresh users have no preferred_model_id. The Go handler emits the
    // field with `omitempty`, so the JSON should not carry a null key —
    // matching what TypeScript clients expect from `preferred_model_id?`.
    const user = await provisionApiUser();
    try {
      const res = await user.api.get('/api/v1/models');
      const raw = await res.text();
      expect(raw.includes('"preferred_model_id":null')).toBe(false);
    } finally {
      await user.api.dispose();
    }
  });
});

test('public trust view exposes route checks without routing or Account settings', async () => {
  const api = await newAnonymousApi();
  try {
    const response = await api.get('/api/v1/public/models?view=trust');
    expect(response.ok()).toBeTruthy();
    const { models } = await response.json();
    expect(models.length).toBeGreaterThan(0);
    for (const row of models) {
      expect(Object.keys(row).sort()).toEqual([
        'host',
        'name',
        'processors',
        'provider',
        'region',
        'verification',
      ]);
    }
    expect(
      models.some(
        (m: { verification?: { logging: string; reviewed_at?: string } }) =>
          m.verification?.logging === 'unknown' && !m.verification?.reviewed_at,
      ),
    ).toBe(true);
    const direct = models.find(
      (m: { provider: string }) => m.provider === 'Infomaniak',
    );
    expect(JSON.stringify(models)).not.toMatch(
      /policy_reviewed_at|policy_expires_at|\"reference\"/,
    );
    expect(direct.processors).toEqual([{ policy: 'infomaniak', name: 'Infomaniak' }]);
    const via = models.find((m: { host: string }) => m.host === 'Google Vertex AI');
    expect(via.processors).toEqual([
      { policy: 'requesty', name: 'Requesty' },
      { policy: 'vertex', name: 'Google Vertex AI' },
    ]);
    expect(response.headers()['cache-control']).toContain('no-store');
  } finally {
    await api.dispose();
  }
});
