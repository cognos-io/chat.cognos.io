import { describe, expect, it } from 'vitest';

import { billingDate } from './pricing';

describe('billing dates', () => {
  it.each([
    ['en', 'January'],
    ['de', 'Januar'],
    ['fr', 'janvier'],
    ['es', 'enero'],
    ['pt', 'janeiro'],
    ['it', 'gennaio'],
  ])('formats a UTC renewal in %s', (lang, month) => {
    expect(billingDate('2027-01-01T00:00:00Z', false, lang)).toContain(month);
  });
  it('skips an absent or invalid reset', () => {
    expect(billingDate(null)).toBe('');
    expect(billingDate('invalid')).toBe('');
  });
});
