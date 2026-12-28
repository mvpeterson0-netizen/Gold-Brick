import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inPool } from '../src/pool.js';
import { newGame, layBrick } from '../src/game.js';

const now = Date.UTC(2027, 0, 5);
const golfers = new Set(['rory mcilroy']);
const nfl = (y2) => ({ league: 'NFL', first: 'a', last: 'b', y2 });

test('active means this season or last', () => {
  assert.equal(inPool(nfl(2026), 'active', golfers, now), true);
  assert.equal(inPool(nfl(2025), 'active', golfers, now), false);
  assert.equal(inPool(nfl(2025), 'retired', golfers, now), true);
  assert.equal(inPool(nfl(null), 'retired', golfers, now), false);
  assert.equal(inPool(nfl(null), 'all', golfers, now), true);
});

test('golf goes by a tournament in the past year', () => {
  const rory = { league: 'PGA', first: 'rory', last: 'mcilroy' };
  const jack = { league: 'PGA', first: 'jack', last: 'nicklaus' };
  assert.equal(inPool(rory, 'active', golfers, now), true);
  assert.equal(inPool(jack, 'active', golfers, now), false);
  assert.equal(inPool(jack, 'retired', golfers, now), true);
  assert.equal(inPool(jack, 'retired', new Set(), now), false);
});

test('next round settings wait for the round to end', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  g.turns = 10;
  g.next = { leagues: ['NHL'], pool: 'active', repeats: false, turns: 20 };
  for (let i = 0; i < 40; i++) {
    assert.deepEqual(g.leagues, ['NFL', 'MLB', 'NBA']);
    layBrick(g, g.turn, { key: `k${i}`, name: 'n', next: 'A', points: 1, views: 9 }, i);
  }
  assert.equal(g.round, 2);
  assert.deepEqual([g.leagues, g.pool, g.repeats, g.turns, g.next], [['NHL'], 'active', false, 20, undefined]);
  assert.equal(g.summary.turns, 10);
});
