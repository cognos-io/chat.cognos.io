import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { type Route, assess, statement } from '../../../packages/ui/processing.ts';

const now = Date.UTC(2026, 0, 1);
const start = new Date(now - 1000).toISOString();
const end = new Date(now + 60000).toISOString();
const dates = { reviewed_at: start, expires_at: end };
const gateway = { name: 'Requesty', policy: 'requesty', ...dates };
const host = { name: 'Google Vertex AI', policy: 'vertex', ...dates };
const verification = {
  status: 'checked' as const,
  logging: 'no',
  training: 'no',
  retention: 'no',
  checked_at: start,
  ...dates,
};
const route: Route = {
  name: 'Model',
  provider: gateway.name,
  host: host.name,
  region: 'eu',
  verification,
  processors: [gateway, host],
};

test('gateway checks and both agreements are separate requirements', () => {
  assert.equal(assess(route, now).level, 'contractual');
  assert.equal(
    assess({ ...route, processors: [gateway, { ...host, expires_at: undefined }] }, now)
      .level,
    'policy',
  );
  for (const edit of [
    { host: 'Other' },
    { region: '' },
    { provider: 'Infomaniak' },
    { processors: [gateway] },
    { processors: [gateway, { ...host, policy: 'unknown' }] },
    { extras: true },
    { verification: undefined },
    { verification: { ...verification, checked_at: end } },
    { verification: { ...verification, reviewed_at: undefined } },
    {
      verification: {
        ...verification,
        expires_at: new Date(now + 3600000).toISOString(),
      },
    },
    { verification: { ...verification, retention: 'unknown' } },
  ])
    assert.equal(assess({ ...route, ...edit }, now).level, 'pending');
  const warning = assess(
    { ...route, verification: { ...verification, logging: 'yes' } },
    now,
  );
  assert.equal(warning.level, 'pending');
  assert.equal(warning.reason, 'warning');
  assert.equal(assess(route, now + 60000).level, 'pending');
  assert.equal(assess({ ...route, recordedAt: now }, now + 60000).level, 'contractual');
  assert.equal(assess({ ...route, recordedAt: NaN }, now).level, 'pending');
});

test('direct policy evidence expires and cannot substitute for a contract', () => {
  const party = {
    name: 'Infomaniak',
    policy: 'infomaniak',
    policy_reviewed_at: start,
    policy_expires_at: end,
  };
  const direct = {
    name: 'Mistral Small',
    provider: party.name,
    region: 'ch',
    processors: [party],
  };
  assert.equal(assess(direct, now).level, 'policy');
  assert.equal(assess(direct, now + 60000).level, 'pending');
  assert.equal(
    assess({ ...direct, processors: [{ ...party, ...dates }] }, now).level,
    'contractual',
  );
});

for (const lang of ['en', 'fr', 'es', 'de', 'it', 'pt']) {
  test('localised statement without message or private reference in ' + lang, () => {
    for (const base of ['../i18n/locales/', '../../../frontend/src/assets/i18n/']) {
      const labels = JSON.parse(
        readFileSync(new URL(base + lang + '.json', import.meta.url), 'utf8'),
      );
      const t = (key: string) => {
        const [section, id] = key.split('.');
        const value = labels[section][id];
        assert.ok(value, key);
        return value;
      };
      const input = {
        ...route,
        name: '<script>',
        message: 'PRIVATE',
        processors: [{ ...gateway, reference: 'PRIVATE' }, host],
      };
      const html = statement(input, lang, t, now);
      assert.ok(html.includes(labels.evidence.contractual));
      assert.ok(html.includes('https://www.requesty.ai/terms'));
      assert.ok(html.includes('&lt;script&gt;'));
      assert.doesNotMatch(html, /PRIVATE|<script>|undefined/);
    }
  });
}
