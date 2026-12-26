import test from 'node:test';
import assert from 'node:assert/strict';
import { rescore } from '../src/worker.js';
import { newGame } from '../src/game.js';

test('old names move to the new tiers and totals are added up again', async () => {
  const game = newGame(['A', 'B', 'C', 'D']);
  game.round = 2;
  Object.assign(game.players[0], { points: 8, rated: 2 });
  game.wall = [{ by: 1, views: 1000, tier: 'Gold Brick', points: 5 }, { by: 2 }];
  const row = { state: JSON.stringify(game), version: 1 };
  const rounds = [{ round: 1, wall: JSON.stringify([{ by: 1, views: 2255, tier: 'Deep cut', points: 3 }]) }];
  let writes = 0;
  const DB = { prepare: (sql) => ({ bind(...args) { this.args = args; return this; },
    first: async () => ({ ...row }),
    all: async () => ({ results: rounds }),
    async run() {
      writes += 1;
      if (sql.startsWith('UPDATE game')) { row.state = this.args[0]; row.version += 1; } else rounds[0].wall = this.args[0];
      return { meta: { changes: 1 } };
    },
  }) };
  const env = { DB }, ctx = { waitUntil() {} };
  await rescore(env, ctx);
  const after = JSON.parse(row.state);
  assert.deepEqual([after.players[0].points, after.players[0].rated, after.players[1].points], [10, 2, 0]);
  assert.equal(after.wall[0].tier, 'Deep cut');
  assert.equal(after.wall[1].points, undefined);
  assert.equal(JSON.parse(rounds[0].wall)[0].points, 5);
  const done = writes;
  await rescore(env, ctx);
  assert.equal(writes, done);
});
