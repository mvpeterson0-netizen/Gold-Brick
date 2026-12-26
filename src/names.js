// Name cleanup and forgiving matching. Shared by the server, the importer tests and nothing else:
// the player list never leaves the server, so the app can't give names away.

const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);

export function normalize(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-\u2010-\u2015]/g, '')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitName(text) {
  const parts = normalize(text).split(' ').filter(Boolean);
  while (parts.length > 2 && SUFFIXES.has(parts[parts.length - 1])) parts.pop();
  if (parts.length < 2) return null;
  return { first: parts[0], last: parts.slice(1).join('') };
}

// Edit distance that counts two swapped letters as one mistake.
export function distance(a, b, max = 3) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before[j - 2] + 1);
      row[j] = best;
      if (best < low) low = best;
    }
    if (low > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

const NICKNAMES = [
  ['mike', 'michael'], ['matt', 'matthew'], ['chris', 'christopher'], ['dan', 'daniel', 'danny'],
  ['dave', 'david'], ['steve', 'steven', 'stephen'], ['joe', 'joseph'], ['nick', 'nicholas'],
  ['tom', 'thomas', 'tommy'], ['tony', 'anthony'], ['alex', 'alexander'], ['rob', 'robert'],
  ['jim', 'james', 'jimmy'], ['ben', 'benjamin'], ['sam', 'samuel'], ['will', 'william'],
  ['greg', 'gregory'], ['jeff', 'jeffrey'], ['josh', 'joshua'], ['andy', 'andrew', 'drew'],
  ['zach', 'zachary', 'zack'], ['pat', 'patrick'], ['ken', 'kenneth', 'kenny'], ['tim', 'timothy'],
];
const sameNickname = (a, b) => NICKNAMES.some((g) => g.includes(a) && g.includes(b));

// Letters people often swap at the start of a last name.
const SOUND_ALIKE = { c: ['k', 's'], k: ['c', 'q'], q: ['k'], s: ['c', 'z'], z: ['s', 'x'], x: ['z'], g: ['j'], j: ['g'], f: ['p'], p: ['f'] };
export const lastInitials = (letter) => [letter, ...(SOUND_ALIKE[letter] || [])];

const allowed = (length) => (length <= 4 ? 1 : length <= 8 ? 2 : 3);

// Spelled right: the last name exactly, and the first name exactly or as a known nickname.
export const spelledRight = (typed, row) => row.last === typed.last && (row.first === typed.first || sameNickname(typed.first, row.first));

// What the confirm screen shows: the first name and two letters of the last name.
export function preview(display) {
  const [first, ...rest] = display.trim().split(/\s+/);
  return `${first} ${rest.join(' ').slice(0, 2)}…`;
}

// rows: [{ first, last, ... }]. Returns { match, others } or { problem: 'none' | 'unsure' }.
export function findPlayer(typed, rows) {
  let best = Infinity;
  let hits = [];
  for (const row of rows) {
    const lastMax = allowed(row.last.length);
    const last = distance(typed.last, row.last, lastMax);
    if (last > lastMax) continue;
    // A nickname counts for a little, so an exact name always beats it.
    let first = sameNickname(typed.first, row.first) && typed.first !== row.first ? 1.5 : 0;
    if (typed.first !== row.first && !first) {
      const firstMax = row.first.length <= 4 ? 1 : 2;
      first = distance(typed.first, row.first, firstMax);
      if (first > firstMax) continue;
    }
    const score = first + last;
    if (score > 3 || score > best) continue;
    if (score < best) { best = score; hits = []; }
    hits.push(row);
  }
  if (!hits.length) return { problem: 'none' };
  const names = new Set(hits.map((h) => h.first + ' ' + h.last));
  if (names.size > 1) return { problem: 'unsure' };
  // Players who share a name: show the longest career, and list the others beside it.
  const length = (p) => (p.y1 && p.y2 ? p.y2 - p.y1 : -1);
  hits.sort((a, b) => length(b) - length(a) || (b.y2 || 0) - (a.y2 || 0));
  const seen = new Set();
  const people = hits.filter((h) => {
    // "-n" marks a second spelling of the same player.
    const id = h.league + ':' + String(h.pid).replace(/-n$/, '');
    return !seen.has(id) && seen.add(id);
  });
  return { match: people[0], others: people.slice(1) };
}
