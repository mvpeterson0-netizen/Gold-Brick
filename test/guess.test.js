import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { newGame, layBrick } from '../src/game.js';

const p = (first, last, league, pid) => ({ first, last, league, pid, display: `${first[0].toUpperCase()}${first.slice(1)} ${last[0].toUpperCase()}${last.slice(1)}`, next: last[0].toUpperCase(), y1: 2000, y2: 2005 });
const PLAYERS = [p('tom', 'brady', 'NFL', 1), p('jan', 'testerson', 'NBA', 2)];

function setup(t, letter) {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  t.mock.method(console, 'log', () => {});
  const game = newGame(['A', 'B', 'C', 'D']);
  if (letter) layBrick(game, 4, { key: 'x y', name: 'X Y', next: letter, league: 'NBA' }, Date.now());
  game.turn = 1;
  const row = { state: JSON.stringify(game), version: 1 };
  const DB = { prepare: (sql) => ({ args: [], bind(...a) { this.args = a; return this; },
    async first() {
      if (sql.includes('FROM game')) return { ...row };
      if (sql.includes('FROM seats')) return { player_id: 1 };
      return { value: '{"publicKey":"k"}' };
    },
    async all() { return { results: sql.includes('FROM players') ? PLAYERS.filter((x) => x.first[0] === this.args[0]) : [] }; },
    async run() { if (sql.startsWith('UPDATE game')) { row.state = this.args[0]; row.version += 1; } return { meta: { changes: 1 } }; },
  }) };
  const send = async (body) => (await worker.fetch(new Request('https://x/api/guess', { method: 'POST', headers: { Authorization: 'Bearer A' }, body: JSON.stringify(body) }), { DB }, { waitUntil() {} })).json();
  return { send, wall: () => JSON.parse(row.state).wall };
}

test('a correctly spelled name is laid at once', async (t) => {
  const { send, wall } = setup(t);
  await send({ name: 'Tom Brady' });
  assert.equal(wall()[0].name, 'Tom Brady');
});

test('a misspelling asks for the league, then a yes, before laying', async (t) => {
  const { send, wall } = setup(t);
  assert.deepEqual(await send({ name: 'Tom Bradey' }), { step: 'league' });
  assert.match((await send({ name: 'Tom Bradey', league: 'MLB' })).error, /Couldn't match/);
  assert.deepEqual(await send({ name: 'Tom Bradey', league: 'NFL' }), { step: 'confirm', preview: 'Tom Br…' });
  assert.equal(wall().length, 0);
  await send({ name: 'Tom Bradey', league: 'NFL', confirm: true });
  assert.equal(wall()[0].name, 'Tom Brady');
});

test('nothing close still asks for the league', async (t) => {
  const { send } = setup(t);
  assert.deepEqual(await send({ name: 'Zed Nobody' }), { step: 'league' });
});

test('the typed first letter has to be the required one', async (t) => {
  const { send } = setup(t, 'J');
  assert.match((await send({ name: 'Dan Testerson' })).error, /start with J/);
});
