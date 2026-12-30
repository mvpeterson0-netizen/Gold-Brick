const app = document.getElementById('app');
const YEAR = new Date().getFullYear();

const store = {
  get: () => { try { return localStorage.getItem('gb-code'); } catch { return null; } },
  set: (v) => { try { v ? localStorage.setItem('gb-code', v) : localStorage.removeItem('gb-code'); } catch { /* private mode */ } },
};

const HELP_KEY = 'gb-seen-help';
let seenHelp = (() => { try { return localStorage.getItem(HELP_KEY) === '1'; } catch { return false; } })();

let code = store.get();
let game = null;
let screen = 'home';
let past = null; // finished games, loaded when Past games is opened
let openRound = null; // the past game left open
// null while checking; true only once the server has saved this phone's sign-up.
let alertsSaved = null;
let alertsFor = null; // the code that was checked
let message = '';
let draft = '';
let pick = null; // the extra steps for a name that isn't spelled right
let busy = false;
// "Who would you pick?"
let peekDraft = '';
let peekPick = null;
let peekMessage = '';
let skew = 0; // server clock minus phone clock

const invite = location.hash.match(/^#join=([A-Za-z0-9]+)$/);
if (invite) { code = invite[1].toUpperCase(); store.set(code); history.replaceState(null, '', location.pathname); }

// Build elements with text only, so nobody's name can be run as code.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (value !== false && value != null) el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== false && c !== undefined));
  return el;
}

async function call(path, body) {
  const reply = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(code ? { Authorization: `Bearer ${code}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await reply.json().catch(() => ({ error: 'No answer from the server.' }));
  if (!reply.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: reply.status, confirm: data.confirm });
  return data;
}

function accept(data) { game = data; skew = data.now - Date.now(); }

async function refresh() {
  if (!code) return start();
  try {
    accept(await call('/api/state'));
    if (alertsFor !== code) syncAlerts();
    // Don't redraw over someone who is typing or ticking boxes.
    if (screen === 'board' && allTime) loadPast();
    else if (screen !== 'next' && screen !== 'past' && screen !== 'vote' && document.activeElement?.id !== 'guess') render();
    else updateClock();
  } catch (error) {
    if (error.status === 401 || error.status === 404) { code = null; store.set(null); game = null; message = error.message; return start(); }
    if (!game) { app.replaceChildren(h('p', { class: 'note' }, "Can't reach the game. Retrying…")); }
  }
}

async function act(path, body) {
  if (busy) return false;
  busy = true; message = ''; render();
  let ok = false;
  try { accept(await call(path, body)); ok = true; } catch (error) { message = error.message; }
  busy = false;
  if (!ok) { try { accept(await call('/api/state')); } catch { /* keep what we have */ } }
  render();
  return ok;
}

async function start() {
  let ready = true;
  try { ready = (await call('/api/status')).ready; } catch { /* show the join screen */ }
  ready ? joinScreen() : setupScreen();
}

function joinScreen() {
  const input = h('input', { type: 'text', id: 'code', autocomplete: 'off', autocapitalize: 'characters', maxlength: '10' });
  app.replaceChildren(
    h('h1', {}, 'GOLD BRICK'),
    h('p', { class: 'note left' }, 'iPhone: tap Share, then “Add to Home Screen”, and open Gold Brick from that icon before entering your code. That is what allows turn alerts.'),
    h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      code = input.value.trim().toUpperCase(); store.set(code); message = '';
      await refresh();
    } }, h('label', {}, 'Your player code', input), h('button', { class: 'primary' }, 'Join the game')),
    message ? h('p', { class: 'error' }, message) : '',
  );
}

function setupScreen() {
  const inputs = ['Your name (game owner)', 'Player 2', 'Player 3', 'Player 4']
    .map((label) => ({ label, el: h('input', { type: 'text', maxlength: '20', required: true }) }));
  app.replaceChildren(
    h('h1', {}, 'GOLD BRICK'),
    h('p', { class: 'note left' }, 'New game. Enter the four players in turn order.'),
    h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      try {
        const made = await call('/api/setup', { names: inputs.map((i) => i.el.value) });
        code = made.code; store.set(code); screen = 'owner'; message = ''; await refresh();
      } catch (error) { message = error.message; setupScreen(); }
    } }, inputs.map((i) => h('label', {}, i.label, i.el)), h('button', { class: 'primary' }, 'Create game')),
    message ? h('p', { class: 'error' }, message) : '',
  );
}

const nameOf = (id) => (id === game.me ? 'You' : game.players[id - 1].name);

function timeLeft() {
  if (game.tally) return 'Waiting on the last scores';
  if (game.deadline === null) return 'No clock until the first name';
  const ms = Math.max(0, game.deadline - (Date.now() + skew));
  return `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m left to play`;
}
function updateClock() { const el = document.querySelector('.clock'); if (el && game) el.textContent = timeLeft(); }

function seasons(b) {
  if (!b.y1) return b.league;
  const end = !b.y2 ? '' : b.y2 >= YEAR ? 'present' : String(b.y2);
  return `${b.league} · ${b.y1}${end === String(b.y1) ? '' : '–' + end}`;
}

const TIER_CLASS = { Star: 'star', Solid: 'solid', Rare: 'rare', 'Deep cut': 'deep', 'Gold Brick': 'gold' };

function chip(brick) {
  if (!brick.tier) return null;
  return h('span', { class: `chip ${TIER_CLASS[brick.tier]}` }, `${brick.tier} +${brick.points}`);
}

// One player's numbers across a list of bricks.
function tally(bricks, id) {
  const mine = bricks.filter((b) => b.by === id);
  const scored = mine.filter((b) => b.points !== undefined);
  const points = scored.reduce((sum, b) => sum + b.points, 0);
  const views = scored.reduce((sum, b) => sum + (b.views || 0), 0);
  const golds = scored.filter((b) => b.tier === 'Gold Brick').length;
  return { mine, rated: scored.length, points, views, golds };
}
const turnsBy = (id) => game.wall.filter((b) => b.by === id).length;

// Scoreboard for this round that floats over the top right of the wall. Tap it to shrink it out of the way.
let boardSmall = false;
function scoreboard() {
  const ranked = game.players.map((p) => ({ ...p, ...tally(game.wall, p.id) })).sort((x, y) => y.points - x.points);
  const top = ranked[0].points;
  const rows = ranked.map((p) => h('tr', { class: [p.id === game.turn && 'turn', p.out && 'out'].filter(Boolean).join(' ') },
    h('th', { scope: 'row' }, top > 0 && p.points === top ? '👑 ' : '', nameOf(p.id)),
    h('td', {}, String(p.points)),
    h('td', {}, p.rated ? (p.points / p.rated).toFixed(1) : '–')));
  return h('div', { class: 'scoreboard' },
    h('div', { class: 'panel' },
      h('button', { type: 'button', 'aria-expanded': String(!boardSmall), onclick: () => { boardSmall = !boardSmall; render(); } },
        boardSmall ? '🏆 Scores' : h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, '🏆'), h('th', {}, 'Total'), h('th', {}, 'Avg'))),
          h('tbody', {}, rows))),
      !boardSmall && h('button', { type: 'button', class: 'expand', onclick: openBoard }, 'Expand ⤢')));
}

let allTime = false;
let boardPick = null; // the league count that was tapped
async function loadPast() {
  try { past = (await call('/api/history')).rounds; } catch (error) { message = error.message; }
  render();
}
function openBoard() {
  screen = 'board'; allTime = false; boardPick = null; past = null; message = ''; render(); window.scrollTo(0, 0);
  loadPast();
}

const short = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1000 ? `${(v / 1000).toFixed(1)}K` : String(v));
const table = (heads, rows) => h('div', { class: 'card' }, h('table', { class: 'board' },
  h('thead', {}, h('tr', {}, heads.map((t) => h('th', {}, t)))), h('tbody', {}, rows)));

function boardScreen() {
  const toggle = (value, label) => h('button', { type: 'button', class: allTime === value && 'on', onclick: () => { allTime = value; boardPick = null; render(); } }, label);
  const top = [header('LEADERBOARD', go('game', 'Close')), h('div', { class: 'toggle' }, toggle(false, 'This round'), toggle(true, 'All time'))];
  if (allTime && !past) return [...top, h('p', { class: 'note' }, message || 'Loading…')];
  const bricks = allTime ? [...past.flatMap((r) => r.wall), ...game.wall] : game.wall;
  const ranked = game.players.map((p) => ({ id: p.id, ...tally(bricks, p.id) })).sort((x, y) => y.points - x.points);
  const leagues = ['NFL', 'MLB', 'NBA', 'PGA', 'NHL'].filter((l) => game.leagues.includes(l) || bricks.some((b) => b.league === l));
  const count = (p, league) => {
    const n = p.mine.filter((b) => b.league === league).length;
    const on = boardPick?.id === p.id && boardPick.league === league;
    return h('td', {}, h('button', { type: 'button', class: on && 'on', disabled: !n, 'aria-label': `${nameOf(p.id)}, ${league}: ${n}`,
      onclick: () => { boardPick = on ? null : { id: p.id, league }; render(); } }, String(n)));
  };
  const picked = boardPick && ranked.find((p) => p.id === boardPick.id).mine.filter((b) => b.league === boardPick.league);
  return [
    ...top,
    table(['', 'Points', 'Gold', 'Avg', 'Views', 'Avg views'], ranked.map((p) => h('tr', {},
      h('th', { scope: 'row' }, nameOf(p.id)),
      h('td', {}, h('b', {}, String(p.points))),
      h('td', {}, h('b', { class: p.golds && 'golds' }, String(p.golds))),
      h('td', {}, p.rated ? (p.points / p.rated).toFixed(1) : '–'),
      h('td', {}, p.rated ? short(p.views) : '–'),
      h('td', {}, p.rated ? short(Math.round(p.views / p.rated)) : '–')))),
    table(['Names by league', ...leagues], ranked.map((p) => h('tr', {}, h('th', { scope: 'row' }, nameOf(p.id)), leagues.map((l) => count(p, l))))),
    picked ? h('div', { class: 'card picks' }, h('b', {}, `${nameOf(boardPick.id)} · ${boardPick.league}`),
      picked.map((b) => h('div', {}, h('span', {}, b.name, b.views === undefined ? null : h('small', {}, ` · ${short(b.views)}`)), chip(b))))
      : h('p', { class: 'note' }, 'Tap a league number to see the names'),
    message && h('p', { class: 'error' }, message),
  ];
}

// The result of the round that just ended, shown once on each phone.
const ROUND_KEY = 'gb-seen-round';
let seenRound = (() => { try { return Number(localStorage.getItem(ROUND_KEY)) || 0; } catch { return 0; } })();
function closeSummary(to) {
  seenRound = game.summary.round;
  try { localStorage.setItem(ROUND_KEY, String(seenRound)); } catch { /* private mode */ }
  screen = to;
  if (to === 'past') { openRound = seenRound; openPast(); return; }
  if (to === 'vote') { openVote(seenRound); return; }
  render(); window.scrollTo(0, 0);
}

function summaryScreen() {
  const s = game.summary;
  const winner = s.winner === game.me ? 'You win' : `${nameOf(s.winner)} wins`;
  const how = s.reason === 'points' ? `${s.rows.find((r) => r.id === s.winner).points} points · ${s.bricks} bricks laid` : `Last one standing · ${s.bricks} bricks laid`;
  return [
    header(`ROUND ${s.round} OVER`),
    h('div', { class: 'card winner' }, h('div', { class: 'cup' }, '🏆'), h('div', { class: 'big' }, winner), h('p', { class: 'note' }, how)),
    ...s.rows.map((r, i) => h('div', { class: 'card row' },
      h('div', {}, h('b', {}, `${i + 1}. ${nameOf(r.id)}`),
        h('p', { class: 'note left' }, [`${r.turns} of ${s.turns || game.roundTurns} turns`, r.out && 'out', r.avgViews !== null && `${r.avgViews.toLocaleString()} avg views`].filter(Boolean).join(' · '))),
      h('b', { class: 'score' }, String(r.points)))),
    s.rarest && h('div', { class: 'card' }, h('p', { class: 'note left' }, `Rarest pick: ${s.rarest.name} (${nameOf(s.rarest.by)}) · ${s.rarest.views.toLocaleString()} views`)),
    game.recent.some((r) => r.round === s.round && r.mine) && h('button', { type: 'button', class: 'primary', onclick: () => closeSummary('vote') }, 'Vote for favorites'),
    h('button', { type: 'button', class: 'primary', onclick: () => closeSummary('game') }, `Start round ${game.round}`),
    h('button', { type: 'button', onclick: () => closeSummary('past') }, 'See the full wall'),
  ];
}

const roundTitle = (round, honoree) => (honoree ? `Rd${round} - ${honoree} Round` : `Round ${round}`);

// Pick up to three favourites that someone else laid in a finished round.
let ballot = null; // { round, wall, picks }
async function openVote(number) {
  screen = 'vote'; message = ''; ballot = null; render(); window.scrollTo(0, 0);
  try {
    const found = (await call('/api/history')).rounds.find((r) => r.round === number);
    ballot = { round: number, wall: found.wall, picks: [] };
  } catch (error) { message = error.message; }
  render();
}

async function castVote() {
  if (!ballot.picks.length && !confirm('Skip voting on this round?')) return;
  if (await act('/api/vote', { round: ballot.round, picks: ballot.picks })) { screen = 'home'; render(); window.scrollTo(0, 0); }
}

function voteScreen() {
  const top = header('FAVORITES', go('home', 'Later'));
  if (!ballot) return [top, h('p', { class: 'note' }, message || 'Loading…')];
  const toggle = (at) => { ballot.picks = ballot.picks.includes(at) ? ballot.picks.filter((x) => x !== at) : [...ballot.picks, at]; render(); };
  const n = ballot.picks.length;
  return [
    top,
    h('p', { class: 'note left' }, `Round ${ballot.round}: pick up to 3 favorites that someone else laid. The most votes names the round. You can't change your vote.`),
    ...ballot.wall.filter((b) => b.by !== game.me).map((b) => {
      const on = ballot.picks.includes(b.at);
      return h('button', { type: 'button', class: `favorite${on ? ' on' : ''}`, 'aria-pressed': String(on), disabled: !on && n >= 3, onclick: () => toggle(b.at) },
        h('span', {}, b.name, h('small', {}, `${b.league} · ${nameOf(b.by)}`)), h('b', {}, on ? '★' : '☆'));
    }),
    h('div', { class: 'submit' },
      message && h('p', { class: 'error', role: 'alert' }, message),
      h('button', { type: 'button', class: 'primary', disabled: busy, onclick: castVote }, n ? `Submit ${n} ${n === 1 ? 'vote' : 'votes'}` : 'Skip this round')),
  ];
}

// What a finished round shows under its title: the vote button, how far voting is, or the counts.
function voteLine(r) {
  const v = r.vote;
  if (v.mine) return h('button', { type: 'button', class: 'primary', onclick: () => openVote(r.round) }, 'Vote for favorites');
  if (v.closed) return v.results.length ? h('p', { class: 'note left' }, `Favorites: ${v.results.map((x) => `${x.name} ${x.votes}`).join(' · ')}`) : null;
  return v.voters ? h('p', { class: 'note left' }, `Favorites: ${v.voted} of ${v.voters} voted`) : null;
}

// A short pop-up the first time this phone sees a newly scored brick.
const SEEN_KEY = 'gb-seen-brick';
let seenBrick = (() => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } })();
function reveal() {
  const brick = game.wall[game.wall.length - 1];
  if (!brick || !brick.tier || brick.at <= seenBrick) return;
  seenBrick = brick.at;
  try { localStorage.setItem(SEEN_KEY, String(seenBrick)); } catch { /* private mode */ }
  document.querySelector('.reveal')?.remove();
  const el = h('div', { class: `reveal ${TIER_CLASS[brick.tier]}`, role: 'status', onclick: () => el.remove() },
    h('div', {},
      h('small', {}, `${nameOf(brick.by)} named`),
      h('b', {}, brick.name),
      h('div', { class: 'big' }, `+${brick.points}`),
      h('span', {}, brick.tier)));
  document.body.append(el);
  setTimeout(() => el.remove(), 3200);
}

// Owner only: correct a name already on a wall.
async function editBrick(brick, round) {
  const name = prompt(`Change ${brick.name} to:`, brick.name)?.trim();
  if (!name || name === brick.name || busy) return;
  busy = true; message = '';
  const send = (force) => call('/api/rename', { round, at: brick.at, name, force });
  try {
    let data;
    try { data = await send(false); } catch (error) {
      if (!error.confirm) throw error;
      if (!confirm(`${error.message} Change it anyway?`)) return;
      data = await send(true);
    }
    accept(data);
    if (screen === 'past') past = (await call('/api/history')).rounds;
  } catch (error) { alert(error.message); } finally { busy = false; }
  render();
}

// Tap a brick: who the player is and how often their Wikipedia page is read.
async function showPlayer(brick, round) {
  document.querySelector('.reveal')?.remove();
  document.querySelector('.sheet')?.remove();
  const views = h('div', { class: 'views' }, '…');
  const info = h('div', { class: 'about' }, h('p', { class: 'note' }, 'Looking up…'));
  const close = () => sheet.remove();
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': brick.name, onclick: (e) => { if (e.target === sheet) close(); } },
    h('div', { class: 'card' },
      h('div', {},
        h('b', { class: 'who' }, brick.name),
        h('p', { class: 'note left' }, seasons(brick)),
        brick.more ? h('p', { class: 'note left' }, `Same name: ${brick.also.map(seasons).join(', ')}`) : null),
      h('div', { class: 'viewbox' }, views, h('span', {}, 'Wikipedia views a month'), chip(brick)),
      info,
      h('p', { class: 'note left' }, `Named by ${nameOf(brick.by)} · ${new Date(brick.at).toLocaleDateString()}`),
      h('button', { type: 'button', class: 'primary', onclick: close }, 'Close')));
  document.body.append(sheet);
  try {
    const data = await call(`/api/player?round=${round}&at=${brick.at}`);
    views.textContent = data.views === null ? 'Not counted yet' : data.views.toLocaleString();
    const w = data.wiki;
    info.replaceChildren(...(w ? [
      w.description ? h('b', {}, w.description) : '',
      w.about ? h('p', {}, w.about) : '',
      w.teams.length ? h('div', {}, h('b', {}, 'Teams'), h('ul', {}, w.teams.map((team) => h('li', {}, team)))) : '',
      w.shared ? h('p', { class: 'note left' }, 'Several athletes share this name. This is the best known one, which is also how points are counted.') : '',
      h('a', { href: w.url, target: '_blank', rel: 'noopener' }, 'Read on Wikipedia'),
    ] : [h('p', { class: 'note left' }, data.offline ? "Can't reach Wikipedia right now. Try again in a minute." : 'No Wikipedia page found for this player.')]));
  } catch (error) {
    views.textContent = '–';
    info.replaceChildren(h('p', { class: 'error' }, error.message));
  }
}

// Holding a finger still on a brick opens the change box. Scrolling or letting go early does nothing.
function longPress(el, action) {
  let timer, x, y, held = false;
  const stop = () => clearTimeout(timer);
  el.addEventListener('pointerdown', (e) => { stop(); held = false; x = e.clientX; y = e.clientY; timer = setTimeout(() => { held = true; action(); }, 600); });
  el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, stop);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  return () => held; // lets a tap tell itself apart from the end of a long press
}

function brickView(brick, round) {
  const space = brick.name.indexOf(' ');
  const first = brick.name.slice(0, space + 1);
  const rest = brick.name.slice(space + 1);
  const el = h('div', { class: ['brick', brick.tier === 'Gold Brick' && 'gold', game.owner && 'holdable'].filter(Boolean).join(' '), role: 'button', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter') showPlayer(brick, round); } },
    h('div', {},
      h('strong', {}, first, h('mark', {}, rest.slice(0, 1)), rest.slice(1)),
      h('small', {}, seasons(brick)),
      chip(brick),
      brick.edited ? h('small', { class: 'also' }, `Changed by ${game.players[0].name}`) : null,
      brick.more ? h('small', { class: 'also' }, `Same name: ${brick.also.map(seasons).join(', ')}${brick.more > brick.also.length ? '…' : ''}`) : null),
    h('small', {}, nameOf(brick.by)));
  const held = game.owner ? longPress(el, () => editBrick(brick, round)) : () => false;
  el.addEventListener('click', () => { if (!held()) showPlayer(brick, round); });
  return el;
}

function lastEvent() {
  const e = game.last;
  if (!e || e.type === 'brick') return null;
  const who = nameOf(e.by);
  if (e.type === 'gaveUp') return `${who} gave up and is out this round.`;
  if (e.type === 'timedOut') return `${who} ran out of time and is out this round.`;
  return `${who} won the last round with a wall of ${e.bricks}.`;
}

const header = (title, ...buttons) => h('header', {}, h('h1', {}, title), h('div', {}, buttons));
const go = (to, label) => h('button', { type: 'button', onclick: () => { screen = to; message = ''; render(); if (to !== 'game') window.scrollTo(0, 0); } }, label);

async function openPast() {
  screen = 'past'; message = ''; past = null; render(); window.scrollTo(0, 0);
  try { past = (await call('/api/history')).rounds; } catch (error) { message = error.message; }
  render();
}

function homeScreen() {
  const mine = game.turn === game.me && !game.tally;
  const enter = go('game', 'Enter game');
  enter.className = 'primary';
  const named = game.recent.find((r) => r.honoree);
  return [
    header('GOLD BRICK', go('help', 'Rules'), go('settings', 'Settings')),
    h('div', { class: 'card' },
      h('b', {}, `Active game · Round ${game.round}`),
      h('p', { class: 'note left' }, `${game.tally ? 'Adding up the round' : mine ? 'Your turn' : `${nameOf(game.turn)}'s turn`} · ${game.wall.length} ${game.wall.length === 1 ? 'brick' : 'bricks'}`),
      h('div', { class: 'clock' }, timeLeft()),
      enter),
    ...game.recent.filter((r) => r.mine).map((r) => h('button', { type: 'button', onclick: () => openVote(r.round) }, `★ Vote on round ${r.round} favorites`)),
    named && h('p', { class: 'note' }, roundTitle(named.round, named.honoree)),
    h('button', { type: 'button', onclick: openPast }, 'Past games'),
    go('records', 'Group results'),
    h('button', { type: 'button', onclick: openNext }, 'Next round'),
    game.owner && go('owner', 'Player codes'),
  ];
}

function pastScreen() {
  let list;
  if (!past) list = [h('p', { class: 'note' }, message || 'Loading…')];
  else if (!past.length) list = [h('p', { class: 'note' }, 'No finished games yet.')];
  else list = past.map((r) => h('details', { class: 'card', open: r.round === openRound, ontoggle: (e) => { if (e.target.open) openRound = r.round; else if (openRound === r.round) openRound = null; } },
    h('summary', {},
      h('b', {}, roundTitle(r.round, r.vote.honoree)),
      h('p', { class: 'note left' }, `${r.winner === game.me ? 'You' : game.players[r.winner - 1].name} won · ${new Date(r.endedAt).toLocaleDateString()} · ${r.wall.length} ${r.wall.length === 1 ? 'brick' : 'bricks'}`)),
    voteLine(r),
    h('div', { class: 'wall' }, r.wall.map((b) => brickView(b, r.round)))));
  return [header('PAST GAMES', go('home', 'Home')), ...list];
}

const turnKey = () => `${game.round}:${game.turn}:${game.wall.length}`;

// Send the typed name. The server either lays it, or asks for the next step.
async function send(extra = {}) {
  if (busy) return;
  const name = draft;
  busy = true; message = ''; render();
  try {
    const data = await call('/api/guess', { name, ...extra });
    if (data.step) pick = { ...data, league: extra.league, turn: turnKey() };
    else { accept(data); pick = null; draft = ''; }
  } catch (error) {
    message = error.message; pick = null;
    try { accept(await call('/api/state')); } catch { /* keep what we have */ }
  }
  busy = false;
  render();
}

// Same steps as laying a brick, but nothing is laid.
async function check(extra = {}) {
  if (busy) return;
  const name = peekDraft;
  busy = true; peekMessage = ''; render();
  try {
    const data = await call('/api/peek', { name, ...extra });
    if (data.step) peekPick = { ...data, league: extra.league, turn: turnKey() };
    else { accept(data); peekPick = null; peekDraft = ''; }
  } catch (error) {
    peekMessage = error.message; peekPick = null;
    try { accept(await call('/api/state')); } catch { /* keep what we have */ }
  }
  busy = false;
  render();
}

const round = (v) => short(v).replace(/\.0+(?=[KM])/, '');
function peekCard() {
  if (game.turn === game.me || game.tally) return null;
  if (peekPick && peekPick.turn !== turnKey()) peekPick = null;
  const left = game.peekLimit - game.peeks.length;
  const input = h('input', { type: 'text', id: 'guess', placeholder: 'First and last name', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'send', oninput: (e) => { peekDraft = e.target.value; } });
  input.value = peekDraft;
  return h('div', { class: 'card' },
    h('b', {}, 'Who would you pick?'),
    h('p', { class: 'note left' }, left > 0 ? 'One check this turn. Only you see it.' : 'You used your check this turn. Only you see it.'),
    game.peeks.map((p) => h('div', { class: 'peek' }, h('span', {}, p.name), h('b', {}, `${round(p.lo)} – ${round(p.hi)}`, h('small', {}, 'views a month')))),
    peekPick ? pickSteps(peekPick, peekDraft, check, () => { peekPick = null; render(); }, 'Yes, check it')
      : left > 0 && h('form', { class: 'card', style: 'padding:0', onsubmit: (e) => {
        e.preventDefault();
        input.blur();
        check();
      } },
        h('label', {}, 'Player name', input),
        h('button', { class: 'primary', disabled: busy }, busy ? 'Checking…' : 'Check name')),
    peekMessage && h('p', { class: 'error', role: 'alert' }, peekMessage));
}

function pickSteps(pick, draft, send, cancel, yes) {
  const back = (label) => h('button', { type: 'button', class: 'danger', disabled: busy, onclick: cancel }, label);
  if (pick.step === 'league') return [
    h('p', { class: 'note left' }, 'You typed ', h('b', {}, draft)),
    h('b', {}, 'Which league did this player play in?'),
    ...game.leagues.map((league) => h('button', { type: 'button', disabled: busy, onclick: () => send({ league }) }, league)),
    back('Go back'),
  ];
  return [
    h('p', { class: 'note left' }, pick.league),
    h('b', { class: 'ask' }, 'Do you mean', h('span', {}, `${pick.preview}?`)),
    h('button', { type: 'button', class: 'primary', disabled: busy, onclick: () => send({ league: pick.league, confirm: true }) }, busy ? 'Checking…' : yes),
    back('No, try again'),
  ];
}

function turnCard() {
  const mine = game.turn === game.me && !game.tally;
  const need = game.letter;
  const input = h('input', { type: 'text', id: 'guess', placeholder: 'First and last name', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'send', oninput: (e) => { draft = e.target.value; } });
  input.value = draft;
  if (pick && (!mine || pick.turn !== turnKey())) pick = null;
  return h('div', { class: 'card' },
    h('div', { class: 'prompt' },
      h('div', { class: 'letter big' }, need || '★'),
      h('div', {},
        h('b', {}, game.tally ? 'Adding up the round' : `${mine ? 'Your turn' : `${nameOf(game.turn)}'s turn`} · ${Math.min(turnsBy(game.turn) + 1, game.roundTurns)} of ${game.roundTurns}`),
        h('div', { class: 'clock' }, timeLeft()),
        h('p', { class: 'note left' }, need ? `First name starts with ${need}` : 'Any player to start the wall'))),
    pick && pickSteps(pick, draft, send, () => { pick = null; render(); }, 'Yes, lay it'),
    mine && !pick && h('form', { class: 'card', style: 'padding:0', onsubmit: (e) => {
      e.preventDefault();
      input.blur();
      send();
    } },
      h('label', {}, 'Player name', input),
      h('button', { class: 'primary', disabled: busy }, busy ? 'Checking…' : 'Lay the brick')),
    mine && !pick && h('button', { type: 'button', class: 'danger', disabled: busy, onclick: () => {
      if (confirm('Give up? You are out until the next round.')) act('/api/giveup', { round: game.round });
    } }, 'Give up'),
    message && h('p', { class: 'error', role: 'alert' }, message),
    h('p', { class: 'note' }, `${rulesLine()}. No suggestions or hints.`));
}

async function saveAlerts(subscription) {
  await call('/api/push', { endpoint: subscription.endpoint });
  alertsSaved = true;
}

// If alerts are already allowed, send the sign-up again so a failed or dropped save repairs itself.
async function syncAlerts() {
  alertsFor = code;
  alertsSaved = null;
  try {
    if (Notification.permission === 'granted') {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) await saveAlerts(subscription);
    }
  } catch { /* the button stays up so they can retry */ }
  alertsSaved = alertsSaved === true;
  if (screen === 'settings') render();
}

function settingsScreen() {
  return [
    header('SETTINGS', go('home', 'Home')),
    h('div', { class: 'card row' },
      h('span', {}, '“Your turn” alerts'),
      alertsSaved === false
        ? h('button', { type: 'button', onclick: enableAlerts }, 'Turn on')
        : h('span', { class: 'note' }, alertsSaved ? 'On for this phone' : 'Checking…')),
    message && h('p', { class: 'error', role: 'alert' }, message),
  ];
}

async function enableAlerts() {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('On iPhone, add Gold Brick to your Home Screen first, then try again from the icon.');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked in your phone settings.');
    const registration = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(game.pushKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await saveAlerts(sub);
    message = '';
    alert("Turn alerts are on for this phone.");
  } catch (error) { message = error.message; }
  render();
}

function gameScreen() {
  return [
    header('GOLD BRICK', go('home', 'Home'), go('help', 'Rules')),
    h('div', { class: 'wall' },
      scoreboard(),
      lastEvent() && h('p', { class: 'note' }, lastEvent()),
      h('p', { class: 'note left' }, `Round ${game.round} · ${game.wall.length} ${game.wall.length === 1 ? 'brick' : 'bricks'}`),
      h('div', { class: 'wall', id: 'bricks' }, game.wall.map((b) => brickView(b, game.round)))),
    turnCard(),
    peekCard(),
  ];
}

function recordsScreen() {
  return [
    header('GROUP RESULTS', go('home', 'Home')),
    ...[...game.players].sort((a, b) => b.wins - a.wins || (b.points || 0) - (a.points || 0)).map((p) => h('div', { class: 'card' },
      h('b', {}, p.id === game.me ? `${p.name} (you)` : p.name),
      h('div', { class: 'stats' }, [[p.wins, 'Wins'], [p.bricks, 'Bricks'], [p.gaveUp, 'Gave up'], [p.timedOut, 'Timed out']]
        .map(([n, label]) => h('div', {}, h('b', {}, String(n)), h('span', {}, label)))),
      h('p', { class: 'note left' }, p.rated ? `${p.points} points · ${(p.points / p.rated).toFixed(1)} per pick · Rarest: ${p.rarest.name}` : 'No points yet'))),
    h('div', { class: 'card row' }, h('span', {}, 'Longest wall ever'), h('b', {}, `${game.longest} bricks`)),
  ];
}

// The settings for the round after this one. They take over when the current round ends.
let nextDraft = null;
const settingsOf = (s) => ({ leagues: [...s.leagues], pool: s.pool || 'all', repeats: s.repeats !== false, turns: s.turns || 15 });
function openNext() {
  screen = 'next'; message = ''; nextDraft = settingsOf(game.next || game); render(); window.scrollTo(0, 0);
}

function nextScreen() {
  const d = game.owner ? nextDraft : settingsOf(game.next || game);
  const golfOff = d.pool !== 'all' && !game.golfReady;
  const seg = (title, options, isOn, pick, note) => h('div', { class: 'card' }, h('b', {}, title),
    h('div', { class: 'seg' }, options.map(([value, label]) => h('button', { type: 'button', class: isOn(value) && 'on', 'aria-pressed': String(isOn(value)),
      disabled: !game.owner || (value === 'PGA' && golfOff), onclick: () => { pick(value); render(); } }, label))),
    note && h('p', { class: 'note left' }, note));
  return [
    header('NEXT ROUND', go('home', 'Home')),
    h('p', { class: 'note left' }, `Starts when round ${game.round} ends. The current round does not change.${game.owner ? '' : ' Only the game owner can change these.'}`),
    seg('Leagues', ['NFL', 'MLB', 'NBA', 'PGA', 'NHL'].map((l) => [l, l]), (l) => d.leagues.includes(l) && !(l === 'PGA' && golfOff),
      (l) => { d.leagues = d.leagues.includes(l) ? d.leagues.filter((x) => x !== l) : [...d.leagues, l]; },
      golfOff && 'PGA is off: the golf activity list has not loaded.'),
    seg('Players', [['all', 'Everyone'], ['active', 'Active only'], ['retired', 'Retired only']], (v) => d.pool === v, (v) => { d.pool = v; }),
    seg('Repeats from earlier rounds', [[true, 'Allowed'], [false, 'Not allowed']], (v) => d.repeats === v, (v) => { d.repeats = v; }, 'No repeats within a round, either way.'),
    seg('Turns each', [[10, '10'], [15, '15'], [20, '20']], (v) => d.turns === v, (v) => { d.turns = v; }),
    game.owner && h('button', { type: 'button', class: 'primary', onclick: async () => {
      if (await act('/api/next', d)) { screen = 'home'; render(); }
    } }, `Save for round ${game.round + 1}`),
    message && h('p', { class: 'error' }, message),
  ];
}

// "NFL, MLB, NBA · active players · no repeats from earlier rounds"
const rulesLine = () => [game.leagues.join(', '), game.pool && game.pool !== 'all' && `${game.pool} players only`, game.repeats === false && 'no repeats from earlier rounds'].filter(Boolean).join(' · ');

function ownerScreen() {
  return [
    header('PLAYER CODES', go('home', 'Home')),
    h('p', { class: 'note left' }, 'Text each friend their own code and this website. Save yours too: it gets you back in on a new phone.'),
    ...(game.invites || []).map((i) => h('div', { class: 'card row' },
      h('div', {}, h('b', {}, game.players[i.id - 1].name), h('div', { class: 'code' }, i.code)),
      h('button', { type: 'button', onclick: async (e) => {
        const text = `Gold Brick: open ${location.origin} and enter code ${i.code}. On iPhone, add it to your Home Screen first.`;
        try { await navigator.share({ text }); } catch { await navigator.clipboard?.writeText(text); e.target.textContent = 'Copied'; }
      } }, 'Share'))),
  ];
}

function closeHelp() {
  seenHelp = true;
  try { localStorage.setItem(HELP_KEY, '1'); } catch { /* private mode */ }
  screen = 'home';
  render();
  window.scrollTo(0, 0);
}

function helpScreen() {
  const section = (title, ...lines) => h('div', { class: 'card' }, h('b', {}, title), h('ul', {}, lines.map((line) => h('li', {}, line))));
  return [
    header('HOW TO PLAY'),
    section('Build the wall',
      'Take turns naming a pro athlete, first and last name.',
      'Your first name must start with the first letter of the last name before yours.',
      'Michael Jordan, then James Harden, then Hakeem Olajuwon.'),
    section('Your turn',
      'You have 24 hours.',
      'Close spelling counts. If it is not exact, you pick the league and confirm.',
      'No repeats in the same round.',
      'Tap any brick to read about that player.',
      'A name that does not match costs you nothing. Try again before time runs out.',
      `Counting this round: ${rulesLine()}.`,
      'No hints or suggestions.'),
    section('Who would you pick?',
      'While you wait, check one name each turn.',
      'You get a rough range of monthly page views, not the exact count or the points.',
      'Only you see your check. Nothing is laid on the wall.'),
    section('Points',
      'Lesser-known players score more: Star 1, Solid 2, Rare 3, Deep cut 5, Gold Brick 8.',
      'Based on monthly Wikipedia page views over the past year.',
      'Players who share a name score as the best known one.',
      'A score is added up fresh each round.'),
    section('Winning',
      'Give up or run out of time and you are out for the round.',
      'The next player has to answer the same letter.',
      `The round ends when one player is left, or when everyone still in has had ${game.roundTurns} turns.`,
      'At the turn limit, the most points that round wins. A tie goes to the rarest pick.',
      'Then a new wall starts.'),
    section('Favorites',
      'After a round, pick up to 3 favorites that someone else laid.',
      'The most votes renames the round after that player. A tie goes to the rarest pick.',
      'Voting closes when everyone has voted, or 24 hours after the first vote. The next round does not wait.'),
    h('button', { type: 'button', class: 'primary', onclick: closeHelp }, seenHelp ? 'Back to home' : 'Got it'),
  ];
}

// The wall opens on the newest brick. It only jumps again when a brick is added, so
// someone scrolled up reading older ones isn't pulled away by the background refresh.
let shownWall = null;
function showNewest() {
  const wall = `${game.round}:${game.wall.length}`;
  if (wall === shownWall) return;
  shownWall = wall;
  window.scrollTo(0, document.documentElement.scrollHeight);
}

function render() {
  if (!game) return;
  if (screen === 'home' && !seenHelp) screen = 'help';
  if ((screen === 'home' || screen === 'game') && game.summary && game.summary.round > seenRound) screen = 'summary';
  else if (screen === 'summary' && !game.summary) screen = 'home';
  const screens = { home: homeScreen, past: pastScreen, settings: settingsScreen, game: gameScreen, records: recordsScreen, next: nextScreen, owner: ownerScreen, help: helpScreen, board: boardScreen, summary: summaryScreen, vote: voteScreen };
  app.replaceChildren(...screens[screen]().filter(Boolean));
  if (screen === 'game') { showNewest(); reveal(); }
  else shownWall = null;
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  shownWall = null; // coming back to the app counts as opening it again
  refresh();
});
setInterval(() => { if (!document.hidden && code && game && !busy) refresh(); }, 15000);
refresh();
