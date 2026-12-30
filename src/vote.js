// After a round, each person picks up to three favourites laid by someone else.
// The athlete with the most votes gets the round named after them.

export const FAVORITES = 3;
export const VOTE_MS = 24 * 60 * 60 * 1000; // counted from the first vote, so old rounds can be voted on too

// Only people with somebody else's brick to choose from get a say.
export const votersFor = (wall, ids) => ids.filter((id) => wall.some((b) => b.by !== id));

export const validPicks = (wall, me, picks) => Array.isArray(picks) && picks.length <= FAVORITES
  && new Set(picks).size === picks.length && picks.every((at) => wall.some((b) => b.at === at && b.by !== me));

// votes: [{ player_id, picks: [at], at }] for one round.
export function voteStatus(wall, ids, votes, me, now) {
  const voters = votersFor(wall, ids);
  const voted = voters.filter((id) => votes.some((v) => v.player_id === id));
  const closesAt = votes.length ? Math.min(...votes.map((v) => v.at)) + VOTE_MS : null;
  const closed = voters.length > 0 && (voted.length === voters.length || (closesAt !== null && now >= closesAt));
  const status = { voted: voted.length, voters: voters.length, closesAt, closed, mine: voters.includes(me) && !closed && !voted.includes(me) };
  if (!closed) return status; // nobody sees a count while voting is open
  // Most votes first; a tie goes to the rarest pick, then the one laid first.
  status.results = wall
    .map((b) => ({ name: b.name, at: b.at, views: b.views ?? Infinity, votes: votes.filter((v) => v.picks.includes(b.at)).length }))
    .filter((r) => r.votes)
    .sort((a, b) => b.votes - a.votes || a.views - b.views || a.at - b.at)
    .map(({ name, votes: count }) => ({ name, votes: count }));
  status.honoree = status.results[0]?.name ?? null;
  return status;
}
