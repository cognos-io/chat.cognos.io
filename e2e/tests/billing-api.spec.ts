import { expect, test } from '@playwright/test';

import { newAnonymousApi, provisionApiUser } from './api-helpers';
import { sealedFixture } from './crypto-helpers';
import { setUserBillingBalance } from './persona-helpers';

interface BillingResponse {
  plan_type: string;
  balance_eur: number;
  currency: string;
}

interface BillingTransaction {
  id: string;
  occurred_at: string;
  type: string;
  amount_eur: number;
  balance_after_eur?: number;
  event_id?: string;
  model_id?: string;
  description?: string;
}

interface BillingTransactionsResponse {
  transactions: BillingTransaction[];
}

test.describe('billing status API', () => {
  test('unauthenticated callers cannot read billing state', async () => {
    const api = await newAnonymousApi();
    try {
      const res = await api.get('/api/v1/billing');
      expect(res.status()).toBe(401);
    } finally {
      await api.dispose();
    }
  });

  test('unauthenticated callers cannot manage payments', async () => {
    const api = await newAnonymousApi();
    try {
      for (const action of [
        'quote',
        'checkout',
        'cancel',
        'resume',
        'repair',
        'retry',
        'refund-request',
        'cap',
        'downgrade',
      ])
        expect((await api.post('/api/v1/billing/' + action)).status()).toBe(401);
      for (const action of ['invoices', 'invoices/x/pdf'])
        expect((await api.get('/api/v1/billing/' + action)).status()).toBe(401);
    } finally {
      await api.dispose();
    }
  });

  test('unauthenticated callers cannot acknowledge the PAYG soft alert', async () => {
    const api = await newAnonymousApi();
    try {
      const res = await api.post('/api/v1/billing/payg-soft-alert/ack');
      expect(res.status()).toBe(401);
    } finally {
      await api.dispose();
    }
  });

  test('newly registered user lands on a recognised plan with a EUR balance', async () => {
    // PocketBase user-create hook auto-provisions a billing row for every
    // new user. The exact plan and balance are operator-configurable, but
    // the contract is: GET /billing must always return a known plan_type
    // (never empty/null) and a numeric balance_eur.
    const user = await provisionApiUser();
    try {
      const res = await user.api.get('/api/v1/billing');
      expect(res.ok(), `billing: ${res.status()} ${await res.text()}`).toBe(true);
      const body = (await res.json()) as BillingResponse;

      expect(['trial', 'personal', 'pro', 'inactive']).toContain(body.plan_type);
      expect(typeof body.balance_eur).toBe('number');
      expect(Number.isFinite(body.balance_eur)).toBe(true);
      // Balance must never be negative in the response — server-side
      // rounding could otherwise leak a stale debit state to the UI.
      expect(body.balance_eur).toBeGreaterThanOrEqual(0);
      expect(body).toMatchObject({
        currency: 'EUR',
        plan_type: 'trial',
        entitlements: { project_memory: true, documents: true },
        catalogue: [
          {
            plan: 'personal',
            monthly_cents: 2900,
            annual_cents: 29000,
            allowance_cents: 1000,
          },
          {
            plan: 'pro',
            monthly_cents: 3900,
            annual_cents: 39000,
            allowance_cents: 1500,
          },
          {
            plan: 'business',
            monthly_cents: 5500,
            annual_cents: 55000,
            allowance_cents: 2000,
          },
        ],
      });
    } finally {
      await user.api.dispose();
    }
  });

  test('a completion uses trial credit and records it to the ledger', async () => {
    // The core money-correctness contract, end to end: sending one chat
    // completion must (a) record a `usage` row in the balance ledger and
    // (b) for a trial user, actually reduce the EUR balance. This is the
    // regression guard for the bug where a sub-rappen per-turn cost rounded
    // to 0 and the trial credit never depleted (and PayG never billed).
    const user = await provisionApiUser();
    try {
      const before = (await (
        await user.api.get('/api/v1/billing')
      ).json()) as BillingResponse;
      const txBefore = (await (
        await user.api.get('/api/v1/billing/transactions')
      ).json()) as BillingTransactionsResponse;

      // Drive the mock AI provider Playwright starts. Reading the full body
      // guarantees the server-side usage recording has run before we re-read.
      const completion = await user.api.post('/api/v1/completions', {
        data: {
          model_id: 'llama-3-3-infomaniak',
          persona_id: 'cognos:simple-assistant',
          system_prompt: 'You are a helpful test persona.',
          messages: [{ role: 'user', content: 'hello there' }],
        },
      });
      expect(completion.ok(), `complete: ${completion.status()}`).toBe(true);
      const stream = await completion.text();
      expect(stream).not.toContain('"type":"error"');

      const txAfter = (await (
        await user.api.get('/api/v1/billing/transactions')
      ).json()) as BillingTransactionsResponse;
      // The turn was recorded to the ledger regardless of plan type.
      expect(txAfter.transactions.length).toBeGreaterThan(txBefore.transactions.length);
      const newest = txAfter.transactions[0];
      expect(newest.type).toBe('usage');
      expect(newest.model_id).toBe('llama-3-3-infomaniak');

      // For a trial user the precise (sub-rappen) cost must reduce the
      // balance — the exact behaviour that was silently broken.
      if (before.plan_type === 'trial') {
        const after = (await (
          await user.api.get('/api/v1/billing')
        ).json()) as BillingResponse;
        expect(after.balance_eur).toBeLessThan(before.balance_eur);
        expect(after.balance_eur).toBeGreaterThan(0);
      }
    } finally {
      await user.api.dispose();
    }
  });

  test('balance is reported in EUR, not Rappen', async () => {
    // The billing handler converts the integer Rappen ledger value into a
    // float EUR amount for the public contract. A regression that
    // forgot to divide by 100 would surface as a huge number — pin a
    // sane upper bound so we'd notice immediately.
    const user = await provisionApiUser();
    try {
      const res = await user.api.get('/api/v1/billing');
      const body = (await res.json()) as BillingResponse;

      // No reasonable seed/plan yields a four-digit EUR balance for a
      // brand-new user. If this fails, suspect a Rappen-as-EUR leak.
      expect(body.balance_eur).toBeLessThan(1000);
    } finally {
      await user.api.dispose();
    }
  });
});

test.describe('billing transactions API', () => {
  test('unauthenticated callers cannot read the ledger', async () => {
    const api = await newAnonymousApi();
    try {
      const res = await api.get('/api/v1/billing/transactions');
      expect(res.status()).toBe(401);
    } finally {
      await api.dispose();
    }
  });

  test('authenticated user receives a transactions array', async () => {
    const user = await provisionApiUser();
    try {
      const res = await user.api.get('/api/v1/billing/transactions');
      expect(res.ok(), `txns: ${res.status()} ${await res.text()}`).toBe(true);
      const body = (await res.json()) as BillingTransactionsResponse;

      expect(Array.isArray(body.transactions)).toBe(true);
      for (const txn of body.transactions) {
        expect(txn.id).toBeTruthy();
        expect(txn.occurred_at).toBeTruthy();
        expect(txn.type).toBeTruthy();
        expect(typeof txn.amount_eur).toBe('number');
      }
    } finally {
      await user.api.dispose();
    }
  });

  test("ledger is scoped to the calling user — never another user's rows", async () => {
    // The strongest privacy invariant on the billing API: a user must
    // only ever see their own ledger. Provision two users, fetch each
    // ledger, and check that no transaction id appears in both responses.
    const userA = await provisionApiUser();
    const userB = await provisionApiUser();
    try {
      const [resA, resB] = await Promise.all([
        userA.api.get('/api/v1/billing/transactions'),
        userB.api.get('/api/v1/billing/transactions'),
      ]);
      expect(resA.ok()).toBe(true);
      expect(resB.ok()).toBe(true);

      const bodyA = (await resA.json()) as BillingTransactionsResponse;
      const bodyB = (await resB.json()) as BillingTransactionsResponse;

      const idsA = new Set(bodyA.transactions.map((t) => t.id));
      for (const txn of bodyB.transactions) {
        expect(idsA.has(txn.id), `user B saw user A's txn id ${txn.id}`).toBe(false);
      }
    } finally {
      await userA.api.dispose();
      await userB.api.dispose();
    }
  });

  test('ledger amounts are reported in EUR and never expose Rappen', async () => {
    // Same Rappen-vs-EUR guard as the billing-state test but for the
    // ledger entries. The handler divides amount_rappen by 100 to produce
    // amount_eur; a regression would show as 4-digit amounts for any
    // realistic transaction.
    const user = await provisionApiUser();
    try {
      const res = await user.api.get('/api/v1/billing/transactions');
      const body = (await res.json()) as BillingTransactionsResponse;
      for (const txn of body.transactions) {
        expect(Math.abs(txn.amount_eur)).toBeLessThan(1000);
        if (typeof txn.balance_after_eur === 'number') {
          expect(txn.balance_after_eur).toBeLessThan(10_000);
        }
      }

      // The response must never carry the raw integer field name —
      // that's an internal accounting detail.
      const raw = await user.api.get('/api/v1/billing/transactions');
      const text = await raw.text();
      expect(text.includes('amount_rappen')).toBe(false);
      expect(text.includes('balance_after_rappen')).toBe(false);
    } finally {
      await user.api.dispose();
    }
  });
});

test('Personal quotas are atomic and Pro unlocks memory without losing existing work', async () => {
  const { api, userId } = await provisionApiUser();
  try {
    await setUserBillingBalance(userId, 0, 'personal');
    expect(await (await api.get('/api/v1/billing')).json()).toMatchObject({
      interval: 'annual',
      allowance_cents: 1000,
      entitlements: {
        documents: false,
        project_limit: 3,
        persona_limit: 3,
        project_memory: false,
      },
    });
    const createProject = () =>
      api.post('/api/v1/projects', {
        data: {
          data: Buffer.from('synthetic fixture').toString('base64'),
          wrapped_project_key: sealedFixture('project-key'),
        },
      });
    const createPersona = () =>
      api.post('/api/v1/personas', {
        data: {
          data: Buffer.concat([Buffer.from('CGS1'), Buffer.alloc(44, 1)]).toString(
            'base64',
          ),
        },
      });
    const first = await createProject();
    expect(first.status()).toBe(201);
    const memory = '/api/v1/projects/' + (await first.json()).id + '/memory';
    const addMemory = () =>
      api.post(memory, {
        data: { data: Buffer.from('synthetic fixture').toString('base64') },
      });
    expect((await addMemory()).status()).toBe(403);
    expect((await createProject()).status()).toBe(201);
    for (const make of [createProject, createPersona]) {
      if (make === createPersona) {
        expect((await make()).status()).toBe(201);
        expect((await make()).status()).toBe(201);
      }
      const attempts = await Promise.all([make(), make()]);
      expect(attempts.map((r) => r.status()).sort()).toEqual([201, 403]);
    }
    // An archived Project frees a slot. Restoring it must take a slot too.
    const path = '/api/v1/projects/' + (await first.json()).id;
    const archive = (archived_at: string) =>
      api.patch(path, {
        data: { archived_at, data: Buffer.from('fixture').toString('base64') },
      });
    expect((await archive(new Date().toISOString())).status()).toBe(200);
    expect((await createProject()).status()).toBe(201);
    expect((await archive('')).status()).toBe(403);
    await setUserBillingBalance(userId, 0, 'pro');
    expect((await archive('')).status()).toBe(200);
    expect((await createPersona()).status()).toBe(201);
    expect((await createProject()).status()).toBe(201);
    const saved = await addMemory();
    expect(saved.status()).toBe(200);
    await setUserBillingBalance(userId, 0, 'personal');
    expect((await api.get(memory)).status()).toBe(200);
    expect(
      (await api.delete('/api/v1/project-memory/' + (await saved.json()).id)).status(),
    ).toBe(204);
    for (const plan of ['unlimited_annual', 'payg', 'personal_monthly', 'pro_annual']) {
      const denied = await api.post('/api/v1/billing/checkout', { data: { plan } });
      expect([400, 503]).toContain(denied.status());
    }
  } finally {
    await api.dispose();
  }
});

test('hosted EUR checkout verifies payment, keeps ownership and records one invoice', async () => {
  const a = await provisionApiUser(),
    b = await provisionApiUser();
  const path = '/api/v1/billing/';
  try {
    const data = {
      plan: 'pro',
      interval: 'annual',
      country: 'DEU',
      postal_code: '10115',
      city: 'Berlin',
      street: 'Test 1',
      name: 'Test buyer',
    };
    for (const bad of [
      { currency: 'CHF' },
      { amount: 1 },
      { plan: 'business' },
      { country: 'BAD' },
    ]) {
      expect(
        (await a.api.post(path + 'quote', { data: { ...data, ...bad } })).ok(),
      ).toBeFalsy();
    }
    const quote = await a.api.post(path + 'quote', { data });
    expect(quote.status()).toBe(200);
    const q = await quote.json();
    expect(q).toMatchObject({ currency: 'EUR', net: 39000, tax: 7410, gross: 46410 });
    const pay = { quote_id: q.id, consent: true };
    expect((await b.api.post(path + 'checkout', { data: pay })).ok()).toBeFalsy();
    expect(
      (await a.api.post(path + 'checkout', { data: { ...pay, consent: false } })).ok(),
    ).toBeFalsy();
    const checkout = await a.api.post(path + 'checkout', { data: pay });
    expect(checkout.status()).toBe(200);
    const { checkout_url: url } = await checkout.json();
    expect(
      (
        await a.api.delete('/api/v1/account', {
          data: { password: a.account.password },
        })
      ).status(),
    ).toBe(409);
    expect(new URL(url).origin).toBe(
      process.env.E2E_AI_MOCK_URL ?? 'http://127.0.0.1:18085',
    );
    expect((await (await a.api.get(path.slice(0, -1))).json()).plan_type).toBe('trial');
    const id = new URL(url).pathname.split('/').pop()!;
    expect((await a.api.post(url, { maxRedirects: 0 })).status()).toBe(303);
    for (let i = 0; i < 2; i++)
      expect((await a.api.post('/webhooks/mollie', { form: { id } })).status()).toBe(
        200,
      );
    expect(await (await a.api.get(path.slice(0, -1))).json()).toMatchObject({
      plan_type: 'pro',
      interval: 'annual',
    });
    const { invoices, deferred_cents } = await (
      await a.api.get(path + 'invoices')
    ).json();
    expect(deferred_cents).toBe(0);
    expect(invoices).toHaveLength(1);

    const controls = async () => (await a.api.get(path + 'invoices')).json();
    const cap = (data: object) => a.api.post(path + 'cap', { data });
    for (const invalid of [
      {},
      { cap_cents: -1 },
      { cap_cents: 0.1 },
      { cap_cents: 0, subject: b.userId },
    ]) {
      expect((await cap(invalid)).ok()).toBeFalsy();
    }
    expect((await cap({ cap_cents: 0 })).status()).toBe(200);
    expect((await controls()).cap_cents).toBe(0);
    const blocked = await a.api.post('/api/v1/images', {
      data: {
        model_id: 'gemini-2-5-flash-image',
        prompt: 'a fox',
        request_id: 'capped-test',
      },
    });
    expect(blocked.status()).toBe(402);
    expect((await blocked.json()).error).toBe('SPENDING_CAP_UNBOUNDED');
    const allowed = await a.api.post('/api/v1/completions', {
      data: {
        model_id: 'llama-3-3-infomaniak',
        persona_id: 'cognos:simple-assistant',
        system_prompt: 'test',
        messages: [{ role: 'user', content: 'test' }],
      },
    });
    expect(allowed.status()).toBe(200);
    expect(
      (await (await a.api.get(path + 'transactions')).json()).transactions[0].model_id,
    ).toBe('llama-3-3-infomaniak');

    expect((await (await b.api.get(path + 'invoices')).json()).cap_cents).toBeNull();
    expect((await cap({ cap_cents: null })).status()).toBe(200);
    const change = (data: object) => a.api.post(path + 'downgrade', { data });
    expect((await change({ projects: [b.userId] })).ok()).toBeFalsy();
    expect((await change({ projects: [], personas: [] })).status()).toBe(200);
    expect(await controls()).toMatchObject({
      cap_cents: null,
      plan: 'pro',
      downgrade: { projects: [], personas: [] },
    });
    expect((await change({ undo: true })).status()).toBe(200);
    expect((await controls()).downgrade).toBeNull();
    expect(invoices[0].gross).toBe(46410);
    const pdf = path + 'invoices/' + invoices[0].id + '/pdf';
    expect((await b.api.get(pdf)).status()).toBe(404);
    expect((await a.api.get(pdf)).ok()).toBeTruthy();
    expect((await a.api.post(path + 'cancel')).status()).toBe(200);
    expect((await (await a.api.get(path.slice(0, -1))).json()).status).toBe(
      'cancels_soon',
    );
    expect((await a.api.post(path + 'resume')).status()).toBe(200);
    const { refundable } = await (await a.api.get(path + 'invoices')).json();
    expect(
      (await b.api.post(path + 'refund-request', { data: { id: refundable } })).ok(),
    ).toBeFalsy();
    expect(
      (await a.api.post(path + 'refund-request', { data: { id: refundable } })).ok(),
    ).toBeTruthy();
    expect((await a.api.post(url + '/refund')).ok()).toBeTruthy();
    for (let i = 0; i < 2; i++)
      expect((await a.api.post('/webhooks/mollie', { form: { id } })).status()).toBe(
        200,
      );
    const documents = await (await a.api.get(path + 'invoices')).json();
    expect(documents.invoices.map((d: { kind: string }) => d.kind)).toEqual([
      'INVOICE',
      'CREDIT_NOTE',
    ]);
    expect(documents.invoices[1].gross).toBe(100);
    expect(documents.refundable).toBeUndefined();

    // A second partial refund must create just its own credit, even on replay.
    expect((await a.api.post(url + '/refund')).ok()).toBeTruthy();
    for (let i = 0; i < 2; i++)
      expect((await a.api.post('/webhooks/mollie', { form: { id } })).status()).toBe(
        200,
      );
    const updated = await (await a.api.get(path + 'invoices')).json();
    expect(updated.documents_pending).toBe(false);
    expect(updated.invoices.map((d: { gross: number }) => d.gross)).toEqual([
      46410, 100, 100,
    ]);
    expect(new Set(updated.invoices.map((d: { id: string }) => d.id)).size).toBe(3);
  } finally {
    await a.api.dispose();
    await b.api.dispose();
  }
});
