import { newGame, turnsFor, layBrick, addPoints, retotal, knockOut, expire, settle, letterNeeded, alertText, LEAGUES } from './game.js';
import { splitName, findPlayer, lastInitials, spelledRight, preview } from './names.js';
import { lookupViews, lookupAbout, rating, SCALE } from './score.js';
import { newVapidKeys, sendPush } from './push.js';
import { inPool, POOLS, TURN_CHOICES } from './pool.js';
import { blur, turnId, PEEK_LIMIT } from './peek.js';
import { voteStatus, validPicks } from './vote.js';

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (message, status = 400) => json({ error: message }, status);

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => ALPHABET[n % ALPHABET.length]).join('');

async function load(db) {
  const row = await db.prepare('SELECT state, version FROM game WHERE id = 1').first();
  return row ? { game: JSON.parse(row.state), version: row.version } : null;
}

// Change the game only if nobody else changed it first; otherwise redo the change on the new copy.
// `change` returns a string to refuse, or nothing to save.
async function update(env, ctx, change) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const found = await load(env.DB);
    if (!found) return { error: 'No game yet', status: 404 };
    const { game, version } = found;
    const turnBefore = `${game.round}:${game.turn}:${game.wall.length}`;
    const roundBefore = game.round;
    const refused = change(game);
    if (refused) return { error: refused, status: 409, game };
    const finished = game.done; // includes the brick that ended the round
    delete game.done;
    const saved = await env.DB.prepare('UPDATE game SET state = ?, version = version + 1 WHERE id = 1 AND version = ?')
      .bind(JSON.stringify(game), version).run();
    if (!saved.meta.changes) continue;
    if (game.round !== roundBefore) {
      await env.DB.prepare('INSERT OR REPLACE INTO rounds (round, ended_at, winner, wall) VALUES (?, ?, ?, ?)')
        .bind(roundBefore, Date.now(), game.last.by, JSON.stringify(finished)).run();
    }
    if (!game.tally && `${game.round}:${game.turn}:${game.wall.length}` !== turnBefore) ctx.waitUntil(notify(env, game.turn));
    return { game };
  }
  return { error: 'The game was busy. Try again.', status: 503 };
}

async function vapid(db) {
  const read = () => db.prepare("SELECT value FROM settings WHERE key = 'vapid'").first();
  let row = await read();
  if (!row) {
    await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid', ?)").bind(JSON.stringify(await newVapidKeys())).run();
    row = await read();
  }
  return JSON.parse(row.value);
}

async function notify(env, playerId) {
  const { results } = await env.DB.prepare('SELECT endpoint FROM pushes WHERE player_id = ?').bind(playerId).all();
  if (!results.length) return;
  const keys = await vapid(env.DB);
  for (const { endpoint } of results) {
    try {
      const reply = await sendPush(endpoint, keys, env.PUSH_CONTACT || 'mailto:owner@example.com');
      if (reply.status === 404 || reply.status === 410) await env.DB.prepare('DELETE FROM pushes WHERE endpoint = ?').bind(endpoint).run();
      else if (!reply.ok) console.log('push refused', reply.status, await reply.text());
    } catch (error) {
      console.log('push failed', error.message);
    }
  }
}

async function myPeeks(db, game, me) {
  const { results } = await db.prepare('SELECT name, lo, hi FROM peeks WHERE turn = ? AND player_id = ? ORDER BY rowid').bind(turnId(game), me).all();
  return results;
}

async function votesByRound(db) {
  const { results } = await db.prepare('SELECT round, player_id, picks, at FROM votes').all();
  const map = new Map();
  for (const v of results) map.set(v.round, [...(map.get(v.round) || []), { ...v, picks: JSON.parse(v.picks) }]);
  return map;
}

// The last few rounds: what each got named, and which still want this player's vote.
async function recentRounds(db, game, me) {
  const { results } = await db.prepare('SELECT round, wall FROM rounds ORDER BY round DESC LIMIT 3').all();
  const votes = results.length ? await votesByRound(db) : new Map();
  const ids = game.players.map((p) => p.id);
  return results.map((r) => ({ round: r.round, ...voteStatus(JSON.parse(r.wall), ids, votes.get(r.round) || [], me, Date.now()) }));
}

// One ballot each for a finished round. An empty list is a pass.
export async function vote(env, game, me, { round, picks }) {
  const row = await env.DB.prepare('SELECT wall FROM rounds WHERE round = ?').bind(round).first();
  if (!row) return fail("That round isn't finished.", 404);
  const wall = JSON.parse(row.wall);
  const status = voteStatus(wall, game.players.map((p) => p.id), (await votesByRound(env.DB)).get(round) || [], me, Date.now());
  if (status.closed) return fail('Voting on that round is closed.', 409);
  if (!status.mine) return fail("You've already voted on that round.", 409);
  if (!validPicks(wall, me, picks)) return fail("Pick up to three names that someone else laid.");
  await env.DB.prepare('INSERT OR IGNORE INTO votes (round, player_id, picks, at) VALUES (?, ?, ?, ?)')
    .bind(round, me, JSON.stringify(picks), Date.now()).run();
  return json(await view(env, game, me));
}

// What one signed-in player is allowed to see.
async function view(env, game, me) {
  const owner = me === 1;
  let invites;
  if (owner) {
    const { results } = await env.DB.prepare('SELECT player_id, code FROM seats ORDER BY player_id').all();
    invites = results.map((r) => ({ id: r.player_id, code: r.code }));
  }
  return { ...game, recent: await recentRounds(env.DB, game, me), peeks: await myPeeks(env.DB, game, me), peekLimit: PEEK_LIMIT, roundTurns: turnsFor(game), golfReady: !!(await env.DB.prepare('SELECT 1 FROM golf_active LIMIT 1').first()), me, owner, letter: letterNeeded(game), invites, now: Date.now(), pushKey: (await vapid(env.DB)).publicKey };
}

async function score(name, leagues) {
  try {
    return rating(await lookupViews(name, leagues));
  } catch (error) {
    console.log('scoring failed', error.message);
    return {}; // left unscored; the timer tries again
  }
}

// Score one brick on the current wall that is still waiting (a failed lookup, or laid before points).
// With a key, only that brick. Returns true while it is still waiting.
async function scorePending(env, ctx, key) {
  const found = await load(env.DB);
  const brick = found?.game.wall.find((b) => b.points === undefined && (!key || b.key === key));
  if (!brick) return;
  const rated = await score(brick.name, [brick.league, ...(brick.also || []).map((a) => a.league)]);
  if (rated.points === undefined) return true;
  await update(env, ctx, (g) => {
    const same = g.wall.find((b) => b.key === brick.key && b.points === undefined);
    if (!same) return 'nothing to do';
    addPoints(g, Object.assign(same, rated));
    settle(g, Date.now());
  });
}

// Put every scored name, past rounds included, on the current tiers and add the totals up again.
// Works from the stored page views, so running it twice gives the same result.
export async function rescore(env, ctx) {
  const found = await load(env.DB);
  if (!found || found.game.scale === SCALE) return;
  const { results } = await env.DB.prepare('SELECT round, wall FROM rounds ORDER BY round').all();
  const apply = (b) => (b.views === undefined ? b : Object.assign(b, rating(b.views)));
  const past = results.map((r) => ({ round: r.round, wall: JSON.parse(r.wall).map(apply) }));
  for (const { round, wall } of past) {
    await env.DB.prepare('UPDATE rounds SET wall = ? WHERE round = ?').bind(JSON.stringify(wall), round).run();
  }
  await update(env, ctx, (g) => {
    // A round that ended a moment ago may not be filed yet. The next run picks it up.
    if (g.round > 1 && past.at(-1)?.round !== g.round - 1) return 'not filed yet';
    g.wall.forEach(apply);
    const bricks = [...past.flatMap((r) => r.wall), ...g.wall].filter((b) => b.points !== undefined);
    retotal(g, bricks);
    g.scale = SCALE;
  });
}

// A lookup that failed while the name was being sent in gets two quick retries.
// The waits stay short because a Worker is only kept alive about 30 seconds after it replies.
// If both fail, the once-a-minute timer keeps trying.
export async function retryScore(env, ctx, key, waits = [2000, 8000]) {
  for (const ms of waits) {
    await new Promise((done) => setTimeout(done, ms));
    if (!(await scorePending(env, ctx, key))) return;
  }
}

async function candidates(db, typed, initial, leagues) {
  const lasts = lastInitials(typed.last[0]);
  const marks = (list) => list.map(() => '?').join(',');
  const { results } = await db.prepare(
    `SELECT first, last, display, next, league, pid, y1, y2 FROM players
     WHERE fi = ? AND li IN (${marks(lasts)}) AND league IN (${marks(leagues)})`,
  ).bind(initial, ...lasts, ...leagues).all();
  return results;
}

const match = async (db, typed, initial, leagues) => findPlayer(typed, await candidates(db, typed, initial, leagues));

// Golfers with a PGA Tour event in the past year.
async function activeGolfers(db) {
  const since = new Date(Date.now() - 366 * 86400000).toISOString().slice(0, 10);
  const { results } = await db.prepare('SELECT name FROM golf_active WHERE last_played >= ?').bind(since).all();
  return new Set(results.map((r) => r.name));
}

async function usedEarlier(db, key) {
  const { results } = await db.prepare('SELECT wall FROM rounds').all();
  return results.some((r) => JSON.parse(r.wall).some((b) => b.key === key));
}

// Everything about a brick that comes from who was named.
const identity = (hit, others) => ({
  key: `${hit.first} ${hit.last}`, name: hit.display, next: hit.next, league: hit.league, y1: hit.y1, y2: hit.y2,
  also: others.slice(0, 3).map(({ league, y1, y2 }) => ({ league, y1, y2 })), more: others.length,
});

// The owner corrects a name already on a wall, this round or a finished one.
// Who laid it and when stay the same. Who won and whose turn it is don't change.
export async function rename(env, ctx, { round, at, name, force }) {
  const typed = splitName(name);
  if (!typed) return fail('Type a first and last name.');
  const { game } = await load(env.DB);
  const current = round === game.round;
  const readWall = async () => {
    const row = await env.DB.prepare('SELECT wall FROM rounds WHERE round = ?').bind(round).first();
    return row && JSON.parse(row.wall);
  };
  const wall = current ? game.wall : await readWall();
  const i = wall ? wall.findIndex((b) => b.at === at) : -1;
  if (i < 0) return fail("Couldn't find that brick. Look again.", 409);

  const answer = await match(env.DB, typed, typed.first[0], game.leagues);
  if (answer.problem) return fail("Couldn't match that. Check it and try again.");
  const hit = answer.match;
  const found = identity(hit, answer.others);
  if (wall.some((b, n) => n !== i && b.key === found.key)) return fail(`${hit.display} is already on that wall.`, 409);

  const breaks = [];
  const before = wall[i - 1];
  const after = wall[i + 1];
  if (before && typed.first[0].toUpperCase() !== before.next) breaks.push(`${hit.display} doesn't start with ${before.next}.`);
  if (after && after.name[0].toUpperCase() !== hit.next) breaks.push(`The next name, ${after.name}, doesn't start with ${hit.next}.`);
  if (breaks.length && force !== true) return json({ error: breaks.join(' '), confirm: true }, 409);

  const rated = await score(hit.display, [hit.league, ...answer.others.map((o) => o.league)]);
  if (rated.points === undefined) return fail("Couldn't score that name right now. Try again in a minute.", 503);
  const swap = (b) => ({ ...found, ...rated, by: b.by, at: b.at, edited: true });

  const { results } = await env.DB.prepare('SELECT round, wall FROM rounds ORDER BY round').all();
  const past = results.map((r) => ({ round: r.round, wall: JSON.parse(r.wall).map((b) => (r.round === round && b.at === at ? swap(b) : b)) }));
  const out = await update(env, ctx, (g) => {
    // A round that ended a moment ago may not be filed yet.
    if (g.round > 1 && past.at(-1)?.round !== g.round - 1) return 'The game moved on. Try again.';
    if (current) {
      const n = g.round === round ? g.wall.findIndex((b) => b.at === at) : -1;
      if (n < 0) return 'The game moved on. Try again.';
      if (g.wall.some((b, m) => m !== n && b.key === found.key)) return `${hit.display} is already on that wall.`;
      g.wall[n] = swap(g.wall[n]);
    }
    retotal(g, [...past.flatMap((r) => r.wall), ...g.wall]);
    if (g.tally) settle(g, Date.now());
  });
  if (out.error) return fail(out.error, out.status);
  if (!current) {
    await env.DB.prepare('UPDATE rounds SET wall = ? WHERE round = ?').bind(JSON.stringify(past.find((r) => r.round === round).wall), round).run();
  }
  return json(await view(env, out.game, 1));
}

// The tap-a-brick card. Only answers for names already on a wall, so it can't be used to look for names.
async function about(env, game, round, at) {
  let wall = game.wall;
  if (round !== game.round) {
    const row = await env.DB.prepare('SELECT wall FROM rounds WHERE round = ?').bind(round).first();
    wall = row ? JSON.parse(row.wall) : [];
  }
  const brick = wall.find((b) => b.at === at);
  if (!brick) return fail("Couldn't find that brick.", 404);
  let wiki = null;
  let offline = false;
  try {
    wiki = await lookupAbout(brick.name, [brick.league, ...(brick.also || []).map((a) => a.league)]);
  } catch (error) {
    console.log('lookup failed', error.message);
    offline = true;
  }
  return json({ views: brick.views ?? null, wiki, offline });
}

// Turn a typed name into one listed player, or the reply that asks for more or says why not.
async function resolve(env, game, typed, { league, confirm }) {
  const need = letterNeeded(game);
  const initial = need ? need.toLowerCase() : typed.first[0];
  // Checked against what was typed, so a near miss can't turn "Dan" into "Jan".
  if (typed.first[0] !== initial) return { reply: fail(`The first name has to start with ${need}.`) };
  const listed = await candidates(env.DB, typed, initial, game.leagues);
  const golfers = game.pool && game.pool !== 'all' ? await activeGolfers(env.DB) : new Set();
  const results = listed.filter((r) => inPool(r, game.pool, golfers));
  // Only for a name typed correctly, so it gives nothing away.
  const exact = (rows) => !findPlayer(typed, rows.filter((r) => spelledRight(typed, r))).problem;
  if (exact(listed) && !exact(results)) return { reply: fail(`That player doesn't count. This round is ${game.pool} players only.`) };
  // A correctly spelled name goes straight on. Anything else asks for the league, then a yes.
  // The league question comes even when nothing is close, so seeing it is no hint.
  let answer = findPlayer(typed, results.filter((r) => spelledRight(typed, r)));
  const checking = !!answer.problem;
  if (checking) {
    if (!league) return { reply: json({ step: 'league' }) };
    answer = findPlayer(typed, results.filter((r) => r.league === league));
    if (answer.problem) return { reply: fail("Couldn't match that. Check it and try again.") };
    if (confirm !== true) return { reply: json({ step: 'confirm', preview: preview(answer.match.display) }) };
    // Namesakes in other leagues still count for the listing and the points.
    const { first, last } = answer.match;
    const all = findPlayer({ first, last }, results.filter((r) => r.first === first && r.last === last));
    const id = (p) => `${p.league}:${String(p.pid).replace(/-n$/, '')}`;
    answer.others = [all.match, ...all.others].filter((p) => id(p) !== id(answer.match));
  }
  const hit = answer.match;
  const key = `${hit.first} ${hit.last}`;
  return { need, answer, hit, key };
}

// A player waiting for their turn asks how obscure a name would be.
async function peek(env, me, { name: typedText, league, confirm }) {
  const typed = splitName(typedText);
  if (!typed) return fail('Type a first and last name.');
  const { game } = await load(env.DB);
  if (game.tally) return fail('The round is over. Adding up the points.', 409);
  if (game.turn === me) return fail("It's your turn. Lay a brick instead.", 409);
  const picked = await resolve(env, game, typed, { league, confirm });
  if (picked.reply) return picked.reply;
  const { answer, hit, key } = picked;
  if (game.wall.some((b) => b.key === key)) return fail(`${hit.display} is already on the wall.`, 409);
  if (game.repeats === false && (await usedEarlier(env.DB, key))) return fail(`${hit.display} was used in an earlier round.`, 409);
  const mine = await myPeeks(env.DB, game, me);
  // Asking about the same name again costs nothing.
  if (!mine.some((p) => p.name === hit.display)) {
    if (mine.length >= PEEK_LIMIT) return fail("You've used your check for this turn.", 409);
    // The first range given for a name is kept for good, so asking again can't narrow it.
    let range = await env.DB.prepare('SELECT lo, hi FROM peeks WHERE key = ? LIMIT 1').bind(key).first();
    if (!range) {
      const rated = await score(hit.display, [hit.league, ...answer.others.map((o) => o.league)]);
      if (rated.views === undefined) return fail("Couldn't look that name up right now. Try again in a minute.", 503);
      const [a, b] = crypto.getRandomValues(new Uint32Array(2));
      range = blur(rated.views, a / 2 ** 32, b / 2 ** 32);
    }
    await env.DB.prepare('INSERT OR IGNORE INTO peeks (turn, player_id, key, name, lo, hi) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(turnId(game), me, key, hit.display, range.lo, range.hi).run();
  }
  return json(await view(env, game, me));
}

async function guess(env, ctx, me, { name: typedText, league, confirm }) {
  const typed = splitName(typedText);
  if (!typed) return fail('Type a first and last name.');
  const found = await load(env.DB);
  const { game } = found;
  if (game.tally) return fail('The round is over. Adding up the points.', 409);
  if (game.turn !== me) return fail("It's not your turn.", 409);
  const picked = await resolve(env, game, typed, { league, confirm });
  if (picked.reply) return picked.reply;
  const { need, answer, hit, key } = picked;
  const onWall = game.wall.some((b) => b.key === key);
  if (game.repeats === false && (await usedEarlier(env.DB, key))) return fail(`${hit.display} was used in an earlier round.`, 409);
  const rated = onWall ? {} : await score(hit.display, [hit.league, ...answer.others.map((o) => o.league)]);
  const out = await update(env, ctx, (g) => {
    if (expire(g, Date.now())) return 'Time ran out on that turn.';
    if (g.tally || g.turn !== me || letterNeeded(g) !== need) return 'The game moved on. Look again.';
    if (g.wall.some((b) => b.key === key)) return `${hit.display} is already on the wall.`;
    layBrick(g, me, { ...identity(hit, answer.others), ...rated }, Date.now());
  });
  if (out.error) return fail(out.error, out.status);
  if (rated.points === undefined) ctx.waitUntil(retryScore(env, ctx, key));
  return json(await view(env, out.game, me));
}

async function api(request, env, ctx, path) {
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};

  if (path === '/api/status') return json({ ready: !!(await load(env.DB)) });

  if (path === '/api/setup' && request.method === 'POST') {
    const names = (Array.isArray(body.names) ? body.names : []).map((n) => String(n).trim().slice(0, 20)).filter(Boolean);
    if (names.length !== 4) return fail('Enter all four names.');
    const made = await env.DB.prepare('INSERT OR IGNORE INTO game (id, state, version) VALUES (1, ?, 1)')
      .bind(JSON.stringify(newGame(names))).run();
    if (!made.meta.changes) return fail('This game is already set up. Ask the owner for your code.', 409);
    const codes = names.map(newCode);
    await env.DB.batch(codes.map((code, i) => env.DB.prepare('INSERT INTO seats (player_id, code) VALUES (?, ?)').bind(i + 1, code)));
    return json({ code: codes[0] });
  }

  // The phone asks for the alert wording when a push arrives. Its private push address says whose phone it is.
  if (path === '/api/alert' && request.method === 'POST') {
    const sub = await env.DB.prepare('SELECT player_id FROM pushes WHERE endpoint = ?').bind(String(body.endpoint || '')).first();
    const found = sub && (await load(env.DB));
    return found && found.game.turn === sub.player_id ? json({ text: alertText(found.game) }) : fail('No alert', 404);
  }

  const code = (request.headers.get('Authorization') || '').replace(/^Bearer /, '').toUpperCase();
  const seat = code && (await env.DB.prepare('SELECT player_id FROM seats WHERE code = ?').bind(code).first());
  if (!seat) return fail('That code is not recognized.', 401);
  const me = seat.player_id;

  // Settle an expired clock before answering anything.
  const found = await load(env.DB);
  if (found.game.deadline !== null && Date.now() >= found.game.deadline) {
    await update(env, ctx, (g) => (expire(g, Date.now()) ? undefined : 'nothing to do'));
  }

  if (path === '/api/state') return json(await view(env, (await load(env.DB)).game, me));
  if (path === '/api/player') {
    const params = new URL(request.url).searchParams;
    return about(env, (await load(env.DB)).game, Number(params.get('round')), Number(params.get('at')));
  }
  if (path === '/api/history') {
    const { results } = await env.DB.prepare('SELECT round, ended_at, winner, wall FROM rounds ORDER BY round DESC LIMIT 100').all();
    const votes = await votesByRound(env.DB);
    const ids = found.game.players.map((p) => p.id);
    return json({ rounds: results.map((r) => ({
      vote: voteStatus(JSON.parse(r.wall), ids, votes.get(r.round) || [], me, Date.now()),
      round: r.round, endedAt: r.ended_at, winner: r.winner,
      wall: JSON.parse(r.wall).map(({ name, next, league, y1, y2, by, at, edited, tier, points, views }) => ({ name, next, league, y1, y2, by, at, edited, tier, points, views })),
    })) });
  }
  if (request.method !== 'POST') return fail('Not found', 404);
  if (path === '/api/guess') return guess(env, ctx, me, body);
  if (path === '/api/peek') return peek(env, me, body);
  if (path === '/api/vote') return vote(env, (await load(env.DB)).game, me, body);
  if (path === '/api/rename') return me === 1 ? rename(env, ctx, body) : fail('Only the game owner can change a name.', 403);

  let change;
  if (path === '/api/giveup') {
    change = (g) => {
      if (g.tally || g.turn !== me || g.round !== body.round) return "It's not your turn.";
      knockOut(g, 'gaveUp', Date.now());
    };
  } else if (path === '/api/next') {
    if (me !== 1) return fail('Only the game owner can change settings.', 403);
    let leagues = LEAGUES.filter((l) => Array.isArray(body.leagues) && body.leagues.includes(l));
    const { pool, repeats, turns } = body;
    if (!POOLS.includes(pool) || !TURN_CHOICES.includes(turns) || typeof repeats !== 'boolean') return fail('Bad settings');
    if (pool !== 'all' && !(await env.DB.prepare('SELECT 1 FROM golf_active LIMIT 1').first())) leagues = leagues.filter((l) => l !== 'PGA');
    if (!leagues.length) return fail('Keep at least one league on.');
    change = (g) => { g.next = { leagues, pool, repeats, turns }; };
  } else if (path === '/api/push') {
    let url;
    try { url = new URL(body.endpoint); } catch { return fail('Bad subscription'); }
    if (url.protocol !== 'https:') return fail('Bad subscription');
    await env.DB.prepare('INSERT OR REPLACE INTO pushes (endpoint, player_id) VALUES (?, ?)').bind(url.href, me).run();
    return json({ ok: true });
  } else return fail('Not found', 404);

  const out = await update(env, ctx, change);
  return out.error ? fail(out.error, out.status) : json(await view(env, out.game, me));
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, ctx, pathname);
    } catch (error) {
      console.log(error.stack);
      return fail('Something went wrong on the server.', 500);
    }
  },

  // Runs on a timer so an expired turn moves on even if nobody opens the app.
  async scheduled(event, env, ctx) {
    const found = await load(env.DB);
    if (found && found.game.deadline !== null && Date.now() >= found.game.deadline) {
      await update(env, ctx, (g) => (expire(g, Date.now()) ? undefined : 'nothing to do'));
    }
    await rescore(env, ctx);
    await scorePending(env, ctx);
  },
};
