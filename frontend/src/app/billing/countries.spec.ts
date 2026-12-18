import { describe, expect, it } from 'vitest';

import { localisedCountries } from './countries';

describe('localisedCountries', () => {
  it('returns ISO alpha-3 codes for every country with valid 3-letter format', () => {
    const countries = localisedCountries('en');
    expect(countries.length).toBeGreaterThan(240);
    const seen = new Set<string>();
    for (const country of countries) {
      expect(country.alpha3).toMatch(/^[A-Z]{3}$/);
      expect(country.label.length).toBeGreaterThan(1);
      expect(seen.has(country.alpha3)).toBe(false);
      seen.add(country.alpha3);
    }
  });

  it.each([
    ['en', 'DEU', 'Germany'],
    ['de', 'DEU', 'Deutschland'],
    ['de', 'CHE', 'Schweiz'],
    ['fr', 'CHE', 'Suisse'],
    ['es', 'DEU', 'Alemania'],
    ['pt', 'CHE', 'Suíça'],
    ['it', 'CHE', 'Svizzera'],
  ])('localises %s label for %s as %s', (locale, alpha3, expected) => {
    const match = localisedCountries(locale).find((c) => c.alpha3 === alpha3);
    expect(match?.label).toBe(expected);
  });
});
