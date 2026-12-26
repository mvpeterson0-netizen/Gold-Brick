import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupViews, matchingTitles, rating, tierFor } from '../src/score.js';
import { newGame, layBrick } from '../src/game.js';

test('tier edges', () => {
  assert.deepEqual([50000, 49999, 20000, 19999, 8000, 7999, 2000, 1999, 0].map((v) => tierFor(v).points), [1, 2, 2, 3, 3, 5, 5, 8, 8]);
  assert.equal(rating(1500).points, 8);
});

const pages = { query: { pages: {
  1: { title: 'Mike Williams (wide receiver, born 1994)', description: 'American football player' },
  2: { title: 'Mike Williams (wide receiver, born 1984)', description: 'American football player' },
  3: { title: 'Mike Williams (DJ)', description: 'Dutch DJ' },
  4: { title: 'Mike Evans', description: 'American football player' },
} } };

test('only the same name in the same sport matches', () => {
  assert.equal(matchingTitles(pages, 'Mike Williams', 'NFL').length, 2);
});

const fake = async (url) => Response.json(url.includes('w/api.php') ? pages
  : { items: [{ views: url.includes('1994') ? 240000 : 12000 }] });

test('a shared name scores as the best known player', async () => {
  assert.equal(await lookupViews('Mike Williams', ['NFL'], { fetcher: fake }), 20000);
});

test('no page is 0 views, but an outage is an error', async () => {
  assert.equal(await lookupViews('Nobody Here', ['NFL'], { fetcher: fake }), 0);
  await assert.rejects(lookupViews('Mike Williams', ['NFL'], { fetcher: async () => new Response('', { status: 503 }) }));
});

test('points add up, including on a game saved before points existed', () => {
  const game = newGame(['A', 'B', 'C', 'D']);
  delete game.players[0].points;
  layBrick(game, 1, { name: 'Tim Dwight', next: 'D', views: 2255, tier: 'Deep cut', points: 5 }, 1);
  assert.equal(game.players[0].points, 5);
  assert.equal(game.players[0].rarest.name, 'Tim Dwight');
});
