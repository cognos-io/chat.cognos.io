import assert from 'node:assert/strict';
import { test } from 'node:test';

import { breakEvenSeconds, sampleAverage } from './work-value.ts';

test('business break-even uses the whole team fee and monthly volume', () => {
  assert.equal(breakEvenSeconds(5500, 4, 100, 40), 198);
  assert.equal(breakEvenSeconds(5500, 2, 150, 40), 66);
  assert.equal(breakEvenSeconds(5500, 2, 60, 40), 165);
  assert.equal(breakEvenSeconds(5500, 1, 100, 40), 50);
  assert.equal(breakEvenSeconds(3850, 3, 100, 40), 104);
});

test('usage averages preserve sub-cent costs for five completed tasks', () => {
  assert.equal(sampleAverage(1, 'en-GB'), '€0.002');
  assert.equal(sampleAverage(25, 'en-GB'), '€0.05');
});

test('no estimate for invalid, incomplete or overflowing samples', () => {
  for (const n of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(sampleAverage(n, 'en-GB'), null);
    assert.equal(breakEvenSeconds(5500, n, 100, 40), null);
    assert.equal(breakEvenSeconds(5500, 4, n, 40), null);
    assert.equal(breakEvenSeconds(5500, 4, 100, n), null);
  }
  assert.equal(breakEvenSeconds(Number.MAX_SAFE_INTEGER, 2, 100, 40), null);
});
