import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { newGame, layBrick } from '../src/game.js';

function setup(t, fetcher) {
  const game = newGame(['A', 'B', 'C', 'D']);
  layBrick(game, 1, { name: 'Mike Williams', next: 'W', league: 'NFL', views: 20000, tier: 'Solid', points: 2 }, 10);
  game.deadline = null;
  const DB = { prepare: (sql) => ({ bind() { return this; }, async first() {
    if (sql.includes('FROM seats')) return { player_id: 2 };
    if (sql.includes('FROM game')) return { state: JSON.stringify(game), version: 1 };
    return null;
  } }) };
  t.mock.method(globalThis, 'fetch', fetcher);
  t.mock.method(console, 'log', () => {});
  return async (query) => {
    const reply = await worker.fetch(new Request(`https://x/api/player?${query}`, { headers: { Authorization: 'Bearer ABC' } }), { DB }, {});
    return { status: reply.status, body: await reply.json() };
  };
}

const page = (title) => ({ title, description: 'American football player', extract: `About ${title}.` });
const wiki = async (url) => Response.json(String(url).includes('w/api.php')
  ? { query: { pages: { 1: page('Mike Williams (born 1994)'), 2: page('Mike Williams (born 1984)') } } }
  : { items: [{ views: String(url).includes('1984') ? 240000 : 12000 }] });

test('a brick shows its stored views and the best known namesake', async (t) => {
  const get = setup(t, wiki);
  const { body } = await get('round=1&at=10');
  assert.equal(body.views, 20000);
  assert.equal(body.wiki.title, 'Mike Williams (born 1984)');
  assert.equal(body.wiki.shared, true);
});

test('only names already on a wall can be looked up', async (t) => {
  const get = setup(t, wiki);
  assert.equal((await get('round=1&at=99')).status, 404);
  assert.equal((await get('round=7&at=10')).status, 404);
});

test('views still show when Wikipedia is down', async (t) => {
  const get = setup(t, async () => new Response('', { status: 503 }));
  const { body } = await get('round=1&at=10');
  assert.deepEqual(body, { views: 20000, wiki: null, offline: true });
});
