// The rules. Pure functions on a plain object, so they can be tested without a server.

export const TURN_MS = 24 * 60 * 60 * 1000;
// A round also ends once everyone still in has laid this many bricks.
export const ROUND_TURNS = 15;
export const LEAGUES = ['NFL', 'MLB', 'NBA', 'PGA', 'NHL'];
export const DEFAULT_LEAGUES = ['NFL', 'MLB', 'NBA'];

export function newGame(names) {
  const players = names.map((name, i) => ({ id: i + 1, name, out: false, wins: 0, bricks: 0, gaveUp: 0, timedOut: 0, points: 0, rated: 0 }));
  return {
    players,
    leagues: [...DEFAULT_LEAGUES],
    round: 1,
    starter: 1,
    turn: 1,
    deadline: null, // the clock starts once the first name is down
    wall: [],
    longest: 0,
    last: null, // what happened most recently, shown to everyone
  };
}

export const letterNeeded = (game) => (game.wall.length ? game.wall[game.wall.length - 1].next : null);

const player = (game, id) => game.players.find((p) => p.id === id);

function nextAlive(game, fromId) {
  const n = game.players.length;
  for (let step = 1; step <= n; step++) {
    const p = game.players[(fromId - 1 + step) % n];
    if (!p.out) return p.id;
  }
  return fromId;
}

export function layBrick(game, playerId, brick, now) {
  game.wall.push({ ...brick, by: playerId, at: now });
  player(game, playerId).bricks += 1;
  if (brick.points) addPoints(game, game.wall[game.wall.length - 1]);
  game.longest = Math.max(game.longest, game.wall.length);
  game.last = { type: 'brick', by: playerId, at: now };
  game.turn = nextAlive(game, playerId);
  game.deadline = now + TURN_MS;
  settle(game, now);
}

// Add a scored brick to its owner's totals. Games saved before points existed have none yet.
export function addPoints(game, brick) {
  const p = player(game, brick.by);
  p.points = (p.points || 0) + brick.points;
  p.rated = (p.rated || 0) + 1;
  if (!p.rarest || brick.views < p.rarest.views) p.rarest = { name: brick.name, views: brick.views };
}

// Add every player's points up again from the bricks, for after an old name changes.
export function retotal(game, bricks) {
  for (const p of game.players) {
    p.points = 0;
    p.rated = 0;
    delete p.rarest;
  }
  for (const b of bricks) if (b.points !== undefined) addPoints(game, b);
}

// reason: 'gaveUp' or 'timedOut'
export function knockOut(game, reason, now) {
  const loser = player(game, game.turn);
  loser.out = true;
  loser[reason] += 1;
  game.last = { type: reason, by: loser.id, at: now };
  const alive = game.players.filter((p) => !p.out);
  if (alive.length > 1) {
    game.turn = nextAlive(game, loser.id);
    game.deadline = now + TURN_MS;
    settle(game, now);
    return;
  }
  finishRound(game, alive[0], { loser: loser.id, reason }, now);
}

export const turnsFor = (game) => game.turns || ROUND_TURNS;
const laid = (game, id) => game.wall.filter((b) => b.by === id);

// Each player's numbers for the round on the wall.
function roundRows(game) {
  return game.players.map((p) => {
    const bricks = laid(game, p.id);
    const views = bricks.filter((b) => b.views !== undefined).map((b) => b.views);
    return {
      id: p.id, out: p.out, turns: bricks.length,
      points: bricks.reduce((sum, b) => sum + (b.points || 0), 0),
      avgViews: views.length ? Math.round(views.reduce((a, b) => a + b, 0) / views.length) : null,
      views: views.sort((a, b) => a - b),
    };
  });
}

// Most points first; a tie goes to the rarest pick, then the next rarest.
function better(a, b) {
  if (a.points !== b.points) return b.points - a.points;
  for (let i = 0; i < Math.min(a.views.length, b.views.length); i++) {
    if (a.views[i] !== b.views[i]) return a.views[i] - b.views[i];
  }
  return 0;
}

// End the round on points once everyone still in has used their turns. A name still waiting
// for its score holds the result (and the clock) until the score is in.
export function settle(game, now) {
  if (game.players.some((p) => !p.out && laid(game, p.id).length < turnsFor(game))) return false;
  if (game.wall.some((b) => b.points === undefined)) {
    game.tally = true;
    game.deadline = null;
    return false;
  }
  const [top] = roundRows(game).filter((r) => !r.out).sort(better);
  finishRound(game, player(game, top.id), { reason: 'points' }, now);
  return true;
}

function finishRound(game, winner, how, now) {
  winner.wins += 1;
  game.last = { type: 'won', by: winner.id, ...how, bricks: game.wall.length, at: now };
  const rows = roundRows(game);
  const rare = game.wall.filter((b) => b.views !== undefined).sort((a, b) => a.views - b.views)[0];
  game.summary = {
    round: game.round, turns: turnsFor(game), winner: winner.id, reason: how.reason, bricks: game.wall.length, at: now,
    rows: rows.sort((a, b) => a.out - b.out || better(a, b)).map(({ views, ...row }) => row),
    rarest: rare ? { name: rare.name, by: rare.by, views: rare.views } : null,
  };
  game.done = game.wall; // the whole finished wall, for filing
  delete game.tally;
  // Settings chosen during the round take over now.
  if (game.next) Object.assign(game, game.next);
  delete game.next;
  const played = game.wall.length > 0;
  game.players.forEach((p) => { p.out = false; });
  game.round += 1;
  game.starter = (game.starter % game.players.length) + 1;
  game.turn = game.starter;
  game.wall = [];
  // A round nobody played doesn't start a clock, so an idle group isn't timed out forever.
  game.deadline = played ? now + TURN_MS : null;
}

export function expire(game, now) {
  if (game.deadline === null || now < game.deadline) return false;
  knockOut(game, 'timedOut', now);
  return true;
}

// The line under "It's your turn" in an alert.
export function alertText(game) {
  const name = (id) => player(game, id).name;
  const { last, wall } = game;
  const brick = wall[wall.length - 1];
  const before = !last ? ''
    : last.type === 'brick' ? `${name(last.by)} named ${brick.name}. `
    : last.type === 'gaveUp' ? `${name(last.by)} gave up. `
    : last.type === 'timedOut' ? `${name(last.by)} ran out of time. `
    : `${name(last.by)} won the round. `;
  const letter = letterNeeded(game);
  const need = letter ? `You need ${'AEFHILMNORSX'.includes(letter) ? 'an' : 'a'} ${letter}.` : 'Name anyone.';
  return `${before}${need}${game.deadline === null ? '' : ' 24 hours'}`;
}
