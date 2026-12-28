import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, layBrick, knockOut, settle, ROUND_TURNS } from '../src/game.js';

const brick = (n, points = 1, views = 90000) => ({ key: `k${n}`, name: `n${n}`, next: 'A', league: 'NFL', points, views });
const play = (g, count, pick = () => brick(g.wall.length)) => {
  for (let i = 0; i < count; i++) layBrick(g, g.turn, pick(g.turn), i);
};

test('the round ends on points after everyone has had their turns', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  const total = ROUND_TURNS * 4;
  play(g, total - 1, (id) => brick(g.wall.length, id === 3 ? 5 : 1));
  assert.equal(g.round, 1);
  play(g, 1);
  assert.equal(g.round, 2);
  assert.equal(g.players[2].wins, 1);
  assert.equal(g.done.length, total);
  assert.equal(g.summary.bricks, total);
  assert.equal(g.wall.length, 0);
});

test('a tie goes to the rarest pick', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  play(g, ROUND_TURNS * 4, (id) => brick(g.wall.length, 1, id === 4 && g.wall.length < 4 ? 100 : 90000));
  assert.equal(g.summary.winner, 4);
});

test('someone who gave up cannot win, and the rest still get their turns', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  play(g, 1, () => brick(0, 8));
  knockOut(g, 'gaveUp', 1); // player 2
  play(g, ROUND_TURNS * 3 - 1);
  assert.equal(g.round, 2);
  assert.equal(g.summary.winner, 1);
  assert.equal(g.summary.rows.at(-1).id, 2);
});

test('an unscored name holds the result until its score arrives', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  play(g, ROUND_TURNS * 4 - 1);
  play(g, 1, () => ({ key: 'x', name: 'x', next: 'A', league: 'NFL' }));
  assert.equal(g.round, 1);
  assert.equal(g.tally, true);
  assert.equal(g.deadline, null);
  Object.assign(g.wall.at(-1), { points: 8, views: 1 });
  assert.equal(settle(g, 5), true);
  assert.equal(g.round, 2);
  assert.equal(g.summary.winner, 4);
  assert.equal(g.tally, undefined);
});
