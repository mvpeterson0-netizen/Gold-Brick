import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, layBrick, knockOut, expire, letterNeeded, TURN_MS } from '../src/game.js';
import { splitName, findPlayer } from '../src/names.js';

const brick = (name, next) => ({ key: name, name, next, league: 'NBA' });

test('turns pass in order and carry the letter', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  assert.equal(g.deadline, null);
  layBrick(g, 1, brick('Michael Jordan', 'J'), 1000);
  assert.equal(g.turn, 2);
  assert.equal(letterNeeded(g), 'J');
  assert.equal(g.deadline, 1000 + TURN_MS);
});

test('a clock only expires after 24 hours', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  layBrick(g, 1, brick('Michael Jordan', 'J'), 0);
  assert.equal(expire(g, TURN_MS - 1), false);
  assert.equal(expire(g, TURN_MS), true);
  assert.equal(g.players[1].timedOut, 1);
  assert.equal(g.turn, 3);
});

test('last one standing wins and a new round starts', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  layBrick(g, 1, brick('Michael Jordan', 'J'), 0);
  knockOut(g, 'gaveUp', 1);
  knockOut(g, 'gaveUp', 2);
  knockOut(g, 'gaveUp', 3); // player 4
  assert.equal(g.players[0].wins, 1);
  assert.equal(g.round, 2);
  assert.equal(g.turn, 2);
  assert.equal(g.wall.length, 0);
  assert.equal(g.longest, 1);
  assert.ok(g.players.every((p) => !p.out));
});

test('an idle group is not timed out forever', () => {
  const g = newGame(['A', 'B', 'C', 'D']);
  g.deadline = 0;
  expire(g, 1);
  g.deadline = 0; expire(g, 2);
  g.deadline = 0; expire(g, 3);
  assert.equal(g.deadline, null);
});

const row = (name, pid = name, y2 = 2000) => {
  const { first, last } = splitName(name);
  return { first, last, display: name, league: 'NBA', pid, y2 };
};
const rows = [row('Hakeem Olajuwon'), row('Michael Jordan'), row('Chris Johnson', 'a', 1999), row('Chris Johnson', 'b', 2014), row('Jalen Williams'), row('Jaylin Williams'), row('Mike Jordan')];
const find = (text) => findPlayer(splitName(text), rows);

test('close spelling is accepted', () => {
  assert.equal(find('hakeem olajawon').match.display, 'Hakeem Olajuwon');
  assert.equal(find('Micheal Jordon').match.display, 'Michael Jordan');
  assert.equal(find('Mike Olajuwon').problem, 'none');
  assert.equal(findPlayer(splitName('Mike Jordan'), [row('Michael Jordan')]).match.display, 'Michael Jordan');
});

test('way off or unclear is refused', () => {
  assert.equal(find('Hank Olson').problem, 'none');
  assert.equal(find('Jaylen Williams').problem, 'unsure');
});

test('shared names take the longest career and list the rest', () => {
  const answer = findPlayer(splitName('Chris Johnson'), [
    { ...row('Chris Johnson', 'a', 2014), y1: 2008 },
    { ...row('Chris Johnson', 'b', 2025), y1: 2024 },
    { ...row('Chris Johnson', 'b-n', 2025), y1: 2024 },
  ]);
  assert.equal(answer.match.pid, 'a');
  assert.equal(answer.others.length, 1);
});

test('an exact name beats a nickname', () => {
  assert.equal(find('Michael Jordan').match.display, 'Michael Jordan');
});

test('suffixes are ignored', () => {
  assert.deepEqual(splitName('Odell Beckham Jr.'), { first: 'odell', last: 'beckham' });
});

test('a small typo beats a nickname guess', () => {
  const answer = findPlayer(splitName('james hardin'), [row('James Harden'), row('Jim Hardin')]);
  assert.equal(answer.match.display, 'James Harden');
});
