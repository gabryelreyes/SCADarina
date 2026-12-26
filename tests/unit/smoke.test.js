import test from 'node:test';
import assert from 'node:assert/strict';

// Placeholder so the unit layer runs before the first real module has checks.
test('the unit layer runs', () => {
  assert.equal(1 + 1, 2);
});
