import test from 'node:test';
import assert from 'node:assert/strict';
import { rename } from '../src/worker.js';
import { newGame, layBrick } from '../src/game.js';

const person = (first, last) => ({ first: first.toLowerCase(), last: last.toLowerCase(), display: `${first} ${last}`, next: last[0], league: 'NBA', pid: first + last, y1: 1990, y2: 2000 });
const PEOPLE = [person('Michael', 'Jordan'), person('Magic', 'Johnson'), person('James', 'Harden'), person('Tim', 'Duncan')];
const brick = (p, by, at, points) => ({ key: `${p.first} ${p.last}`, name: p.display, next: p.next, league: 'NBA', views: 1e6, tier: 'Star', points, by, at });

function setup(t) {
  const game = newGame(['A', 'B', 'C', 'D']);
  game.round = 2;
  layBrick(game, 1, brick(PEOPLE[0], 1, 10, 1), 10);
  layBrick(game, 2, brick(PEOPLE[2], 2, 20, 1), 20);
  const row = { state: JSON.stringify(game), version: 1 };
  const old = { round: 1, wall: JSON.stringify([brick(PEOPLE[3], 3, 5, 1)]) };
  const DB = { prepare: (sql) => ({ args: [], bind(...args) { this.args = args; return this; },
    async first() {
      if (sql.includes('FROM game')) return { ...row };
      if (sql.includes('FROM rounds')) return this.args[0] === 1 ? { wall: old.wall } : null;
      return { value: '{"publicKey":"k"}' };
    },
    async all() {
      if (sql.includes('FROM players')) return { results: PEOPLE.filter((p) => p.first[0] === this.args[0]) };
      if (sql.includes('FROM rounds')) return { results: [{ ...old }] };
      return { results: [] };
    },
    async run() {
      if (sql.startsWith('UPDATE game')) { row.state = this.args[0]; row.version += 1; }
      if (sql.startsWith('UPDATE rounds')) old.wall = this.args[0];
      return { meta: { changes: 1 } };
    },
  }) };
  t.mock.method(globalThis, 'fetch', async (url) => (String(url).includes('pageviews')
    ? Response.json({ items: [{ views: 100 }] })
    : Response.json({ query: { pages: { 1: { title: decodeURIComponent('Magic Johnson'), description: 'American basketball player' } } } })));
  t.mock.method(console, 'log', () => {});
  return { env: { DB }, ctx: { waitUntil() {} }, state: () => JSON.parse(row.state), past: () => JSON.parse(old.wall) };
}

test('a name on the current wall can be changed, keeping who laid it', async (t) => {
  const { env, ctx, state } = setup(t);
  const reply = await rename(env, ctx, { round: 2, at: 10, name: 'Magic Johnson' });
  assert.equal(reply.status, 200);
  const g = state();
  assert.equal(g.wall[0].name, 'Magic Johnson');
  assert.equal(g.wall[0].by, 1);
  assert.equal(g.wall[0].edited, true);
  assert.equal(g.turn, 3);
  assert.equal(g.players[0].points, g.wall[0].points);
});

test('breaking the chain needs a confirmation', async (t) => {
  const { env, ctx, state } = setup(t);
  const reply = await rename(env, ctx, { round: 2, at: 10, name: 'Tim Duncan' });
  assert.equal((await reply.json()).confirm, true);
  assert.equal(state().wall[0].name, 'Michael Jordan');
});

test('a name in a finished round can be changed', async (t) => {
  const { env, ctx, past, state } = setup(t);
  const reply = await rename(env, ctx, { round: 1, at: 5, name: 'Magic Johnson' });
  assert.equal(reply.status, 200);
  assert.equal(past()[0].name, 'Magic Johnson');
  assert.equal(state().players[2].points, past()[0].points);
});

test('a name already on that wall is refused', async (t) => {
  const { env, ctx } = setup(t);
  const reply = await rename(env, ctx, { round: 2, at: 10, name: 'James Harden', force: true });
  assert.equal(reply.status, 409);
});
