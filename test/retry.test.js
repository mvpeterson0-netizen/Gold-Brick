import test from 'node:test';
import assert from 'node:assert/strict';
import { retryScore } from '../src/worker.js';
import { newGame, layBrick } from '../src/game.js';

function setup() {
  const game = newGame(['A', 'B', 'C', 'D']);
  layBrick(game, 1, { key: 'chauncey billups', name: 'Chauncey Billups', next: 'B', league: 'NBA' }, Date.now());
  const row = { state: JSON.stringify(game), version: 1 };
  const DB = { prepare: (sql) => ({ bind(...args) { this.args = args; return this; },
    first: async () => (sql.includes('FROM game') ? { ...row } : null),
    all: async () => ({ results: [] }),
    async run() { if (sql.startsWith('UPDATE game')) { row.state = this.args[0]; row.version += 1; } return { meta: { changes: 1 } }; },
  }) };
  return { env: { DB }, ctx: { waitUntil() {} }, wall: () => JSON.parse(row.state).wall };
}

function wikipedia(t, failures) {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls += 1;
    if (calls <= failures) return new Response('', { status: 503 });
    return String(url).includes('pageviews')
      ? Response.json({ items: [{ views: 1200000 }] })
      : Response.json({ query: { pages: { 1: { title: 'Chauncey Billups', description: 'American basketball player' } } } });
  });
  t.mock.method(console, 'log', () => {});
  return () => calls;
}

test('a failed lookup is retried and scored', async (t) => {
  wikipedia(t, 1);
  const { env, ctx, wall } = setup();
  await retryScore(env, ctx, 'chauncey billups', [0, 0]);
  assert.equal(wall()[0].tier, 'Star');
});

test('retries stop after two tries', async (t) => {
  const calls = wikipedia(t, 99);
  const { env, ctx, wall } = setup();
  await retryScore(env, ctx, 'chauncey billups', [0, 0]);
  assert.equal(calls(), 2);
  assert.equal(wall()[0].points, undefined);
});
