// How obscure a player is, from average monthly English Wikipedia views over the last 12 full months.
// Looked up only after a name is accepted, so it never hints at who to name.
import { normalize } from './names.js';
import { parseTeams } from './teams.js';

export const TIERS = [
  { name: 'Star', min: 50000, points: 1 },
  { name: 'Solid', min: 20000, points: 2 },
  { name: 'Rare', min: 8000, points: 3 },
  { name: 'Deep cut', min: 500, points: 5 },
  { name: 'Gold Brick', min: 0, points: 8 },
];
export const tierFor = (views) => TIERS.find((t) => views >= t.min);

const SPORT = {
  NFL: { search: 'football', match: /american football|gridiron|national football league/i },
  MLB: { search: 'baseball', match: /baseball/i },
  NBA: { search: 'basketball', match: /basketball/i },
  NHL: { search: 'ice hockey', match: /hockey/i },
  PGA: { search: 'golfer', match: /golf/i },
};
const SUFFIX = / (jr|sr|ii|iii|iv|v)$/;
const bare = (name) => normalize(name.replace(/\s*\(.*\)$/, '')).replace(SUFFIX, '').replace(/ /g, '');

// Wikipedia pages that are this name AND this sport.
export function matchingPages(reply, name, league) {
  const want = bare(name);
  const redirected = new Set((reply.query?.redirects || []).filter((r) => bare(r.from) === want).map((r) => r.to));
  return Object.values(reply.query?.pages || {})
    .filter((p) => (bare(p.title) === want || redirected.has(p.title)) && SPORT[league].match.test(`${p.description || ''} ${p.extract || ''}`));
}
export const matchingTitles = (reply, name, league) => matchingPages(reply, name, league).map((p) => p.title);

const stamp = (date) => date.toISOString().slice(0, 10).replace(/-/g, '') + '00';

async function getJson(url, signal, fetcher) {
  const reply = await fetcher(url, { signal, headers: { 'User-Agent': 'gold-brick-game/1.0 (private friends game)' } });
  if (reply.status === 404) return null;
  if (!reply.ok) throw new Error(`Wikipedia answered ${reply.status}`);
  return reply.json();
}

async function monthlyViews(title, now, signal, fetcher) {
  const today = new Date(now);
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 12, 1));
  const data = await getJson(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(title.replace(/ /g, '_'))}/monthly/${stamp(start)}/${stamp(end)}`, signal, fetcher);
  return Math.round((data?.items || []).reduce((sum, i) => sum + i.views, 0) / 12);
}

// Every Wikipedia page for an athlete of this name in these sports, by title.
async function findPages(name, leagues, signal, fetcher) {
  const pages = new Map();
  for (const league of new Set(leagues)) {
    const query = new URLSearchParams({
      action: 'query', format: 'json', generator: 'search', gsrsearch: `${name} ${SPORT[league].search}`, gsrlimit: '10',
      prop: 'description|extracts', exintro: '1', explaintext: '1', exsentences: '2', exlimit: 'max', redirects: '1',
    });
    const reply = await getJson(`https://en.wikipedia.org/w/api.php?${query}`, signal, fetcher);
    if (!reply) throw new Error('Wikipedia search unavailable');
    for (const page of matchingPages(reply, name, league)) pages.set(page.title, page);
  }
  return [...pages.values()];
}

// Average monthly views. When several athletes share the name, the best known one counts,
// so a common name can't be used to collect extra points. No page at all counts as 0.
// Throws if Wikipedia can't be reached; the caller tries again later.
export async function lookupViews(name, leagues, { now = Date.now(), fetcher = (...a) => fetch(...a), signal = AbortSignal.timeout(5000) } = {}) {
  const titles = (await findPages(name, leagues, signal, fetcher)).map((page) => page.title);
  const views = await Promise.all(titles.map((t) => monthlyViews(t, now, signal, fetcher)));
  return Math.max(0, ...views);
}

// Teams are an extra: if this part fails, the rest of the card still shows.
async function lookupTeams(title, signal, fetcher) {
  const query = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: title });
  try {
    const reply = await getJson(`https://en.wikipedia.org/w/api.php?${query}`, signal, fetcher);
    return parseTeams(reply?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content || '');
  } catch {
    return [];
  }
}

// The short description of the best known athlete of this name, the same one the points come from.
// Null when there is no page. Throws if Wikipedia can't be reached.
export async function lookupAbout(name, leagues, { now = Date.now(), fetcher = (...a) => fetch(...a), signal = AbortSignal.timeout(5000) } = {}) {
  const pages = await findPages(name, leagues, signal, fetcher);
  if (!pages.length) return null;
  const views = pages.length > 1 ? await Promise.all(pages.map((page) => monthlyViews(page.title, now, signal, fetcher))) : [0];
  const best = pages[views.indexOf(Math.max(...views))];
  return {
    title: best.title, teams: await lookupTeams(best.title, signal, fetcher), description: best.description || '', about: best.extract || '', shared: pages.length > 1,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(best.title.replace(/ /g, '_'))}`,
  };
}

// Raise this when the tiers change, so names already scored are moved to the new scale.
export const SCALE = 2;

export function rating(views) {
  const tier = tierFor(views);
  return { views, tier: tier.name, points: tier.points };
}
