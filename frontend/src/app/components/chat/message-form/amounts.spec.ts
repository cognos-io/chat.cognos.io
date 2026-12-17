import { visibleAmounts } from './amounts';

describe('visibleAmounts', () => {
  it.each([
    ['Offer 15% or 5,5 %', ['15%', '5,5 %']],
    ['£420, CHF 1’240.00 and 1.234,50 €', ['£420', 'CHF 1’240.00', '1.234,50 €']],
    ['+44 7700 900123 and [[PII_CUSTOM_A881AD]]', []],
    ['', []],
  ] as const)('preserves the exact original values in %s', (text, expected) => {
    expect([...visibleAmounts(text)]).toEqual(expected);
  });
});
