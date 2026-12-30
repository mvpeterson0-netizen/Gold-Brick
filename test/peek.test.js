import test from 'node:test';
import assert from 'node:assert/strict';
import { blur } from '../src/peek.js';

test('the range always holds the true count and never collapses', () => {
  for (const views of [0, 150, 900, 5000, 21000, 480000]) {
    for (const a of [0, 0.5, 0.999]) {
      for (const b of [0, 0.5, 0.999]) {
        const { lo, hi } = blur(views, a, b);
        assert.ok(lo <= views && views <= hi && hi > lo, `${views}: ${lo}-${hi}`);
      }
    }
  }
});
