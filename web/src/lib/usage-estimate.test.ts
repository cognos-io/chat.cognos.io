import assert from 'node:assert/strict';
import { test } from 'node:test';

import { taskCount } from '../../../packages/ui/usage-estimate.ts';

test('the estimate rounds down after pooling the allowance for five comparable tasks', () => {
  assert.equal(taskCount(1000, 25, 1), 200);
  assert.equal(taskCount(2000, 30, 3), 1000);
  assert.equal(taskCount(1000, 33, 1), 151);
  assert.equal(taskCount(1000, 6000, 1), 0);
});

test('reject unusable samples and overflow instead of estimating from them', () => {
  for (const value of [0, -1, 0.5, Number.NaN, Infinity, 1e20]) {
    assert.equal(taskCount(1000, value, 1), null);
    assert.equal(taskCount(1000, 25, value), null);
  }
  assert.equal(taskCount(1000, 1, Number.MAX_SAFE_INTEGER), null);
});
