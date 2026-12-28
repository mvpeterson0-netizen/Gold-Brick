// Which players count in a round: everyone, only active ones, or only retired ones.
import { normalize } from './names.js';

export const POOLS = ['all', 'active', 'retired'];
export const TURN_CHOICES = [10, 15, 20];

// Active means this season or last. Golf has no seasons, so it goes by a tournament in the past year.
// `golfers` is the set of golfer names who have one, as "first last".
export function inPool(row, pool, golfers, now = Date.now()) {
  if (!pool || pool === 'all') return true;
  if (row.league === 'PGA') {
    if (!golfers.size) return false;
    const played = golfers.has(`${normalize(row.first)} ${normalize(row.last)}`);
    return pool === 'active' ? played : !played;
  }
  if (!row.y2) return false;
  const active = row.y2 >= new Date(now).getUTCFullYear() - 1;
  return pool === 'active' ? active : !active;
}
