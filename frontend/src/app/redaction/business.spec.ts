import { describe, expect, it } from 'vitest';

import { newKeyPair } from '../crypto/sealed-box';
import { businessMatches, openRules, parseRules, sealRules } from './business';

describe('Business rules', () => {
  it('covers overlapping, multiline and canonically equivalent values', () => {
    const r = parseRules('Café\nfé shop\naba\nA\\nB', 'WO- 6', true, true);
    const text = 'Cafe\u0301 shop ababa A\nB WO-123456 WO-1234567 2026-12-17 €420 3,5%';
    expect(businessMatches(text, r).map((x) => x.value)).toEqual([
      'Café shop',
      'ababa',
      'A\nB',
      'WO-123456',
      '€420',
      '3,5%',
    ]);
  });
  it('matches signed and grouped figures without consuming dates or batch numbers', () => {
    const r = parseRules('', '', true, true);
    const text =
      '2026-12-17 WO-123456 -2,75% CHF -23’500.55 1.250.000,30 EUR EUR1250 7%';
    expect(businessMatches(text, r).map((x) => x.value)).toEqual([
      '-2,75%',
      'CHF -23’500.55',
      '1.250.000,30 EUR',
      'EUR1250',
      '7%',
    ]);
  });
  it('protects the union with an overlapping personal detection', () => {
    const personal = businessMatches(
      'Jane@example.test',
      parseRules('Jane@example.test', '', false, false),
    );
    expect(
      businessMatches(
        'Jane@example.test',
        parseRules('Jane', '', false, false),
        personal,
      ).map((x) => x.value),
    ).toEqual(['Jane@example.test']);
  });
  it.each([
    ['foo\nfoo', ''],
    ['', 'WO- 0'],
    ['', 'WO- 17'],
    ['', 'A 1.5'],
    ['a'.repeat(129), ''],
    ['x\n\ny', ''],
    [Array.from({ length: 101 }, (_, i) => String(i)).join('\n'), ''],
  ])('rejects invalid rules', (a, b) =>
    expect(() => parseRules(a, b, false, false)).toThrow(),
  );
  it('binds the envelope to the org, account, revision and key', () => {
    const pair = newKeyPair(),
      rules = parseRules('Synthetic', '', false, false);
    const box = sealRules(rules, pair.publicKey, 'org', 'a', 2);
    expect(openRules(box, pair, 'org', 'a', 2)).toEqual(rules);
    expect(() => openRules(box, pair, 'org', 'a', 3)).toThrow();
    expect(() => openRules(box, pair, 'other', 'a', 2)).toThrow();
    expect(() => openRules(box, pair, 'org', 'b', 2)).toThrow();
    expect(() => openRules(box, newKeyPair(), 'org', 'a', 2)).toThrow();
  });
});
