import test from 'node:test';
import assert from 'node:assert/strict';
import { voteStatus, validPicks, VOTE_MS } from '../src/vote.js';

const ids = [1, 2, 3, 4];
const wall = [1, 2, 3, 4].map((by) => ({ by, at: by * 10, name: `P${by}`, views: by * 100 }));
const ballot = (player_id, picks, at = 1000) => ({ player_id, picks, at });

test('counts stay hidden until everyone has voted', () => {
  const s = voteStatus(wall, ids, [ballot(1, [20]), ballot(2, [30])], 3, 2000);
  assert.equal(s.closed, false);
  assert.equal(s.mine, true);
  assert.equal(s.honoree, undefined);
  assert.equal(s.results, undefined);
});

test('the most votes names the round', () => {
  const s = voteStatus(wall, ids, [ballot(1, [30]), ballot(2, [30, 40]), ballot(3, [40]), ballot(4, [30])], 1, 2000);
  assert.equal(s.honoree, 'P3');
  assert.deepEqual(s.results, [{ name: 'P3', votes: 3 }, { name: 'P4', votes: 2 }]);
});

test('a tie goes to the rarest pick', () => {
  const s = voteStatus(wall, ids, [ballot(1, [40]), ballot(2, [10]), ballot(3, []), ballot(4, [])], 1, 2000);
  assert.equal(s.honoree, 'P1');
});

test('voting closes a day after the first vote', () => {
  const s = voteStatus(wall, ids, [ballot(1, [20])], 2, 1000 + VOTE_MS);
  assert.equal(s.closed, true);
  assert.equal(s.mine, false);
  assert.equal(s.honoree, 'P2');
});

test('no name if everyone passes, and no vote on an empty round', () => {
  assert.equal(voteStatus(wall, ids, ids.map((id) => ballot(id, [])), 1, 2000).honoree, null);
  assert.equal(voteStatus([], ids, [], 1, 2000).mine, false);
});

test('only three of other people\'s names', () => {
  assert.equal(validPicks(wall, 1, [20, 30, 40]), true);
  assert.equal(validPicks(wall, 1, [10]), false);
  assert.equal(validPicks(wall, 1, [20, 20]), false);
  assert.equal(validPicks([...wall, { by: 2, at: 50 }], 1, [20, 30, 40, 50]), false);
});
