// The rules. Pure functions on a plain object, so they can be tested without a server.

export const TURN_MS = 24 * 60 * 60 * 1000;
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
    return;
  }
  const winner = alive[0];
  winner.wins += 1;
  game.last = { type: 'won', by: winner.id, loser: loser.id, reason, bricks: game.wall.length, at: now };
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
