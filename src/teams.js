// Teams and seasons, read from the box at the top of a player's Wikipedia page.

// Split the infobox into its "name = value" lines, ignoring bars inside links and templates.
function infobox(wikitext) {
  const text = wikitext.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '');
  const start = text.search(/\{\{\s*Infobox/i);
  const fields = {};
  if (start < 0) return fields;
  let depth = 0;
  let part = '';
  const keep = () => {
    const eq = part.indexOf('=');
    if (eq > 0) fields[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
    part = '';
  };
  for (let i = start; i < text.length; i++) {
    const two = text.slice(i, i + 2);
    if (two === '{{' || two === '[[') { depth++; part += two; i++; }
    else if (two === '}}' || two === ']]') {
      depth--;
      if (!depth) break;
      part += two; i++;
    } else if (text[i] === '|' && depth === 1) keep();
    else part += text[i];
  }
  keep();
  return fields;
}

// {{nbay|2000|end}} is the season that ends in 2001; {{nbay|2001|full=y}} is 2001–02.
function season(template) {
  const [kind, ...args] = template.split('|').map((s) => s.trim());
  const years = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
  if (!years.length) return '';
  if (/^nba/i.test(kind)) {
    if (args.some((a) => a.startsWith('full'))) return `${years[0]}–${String(years[0] + 1).slice(2)}`;
    return String(years[0] + (args.includes('end') ? 1 : 0));
  }
  return [...new Set(years)].join('–');
}

const plain = (value) => value
  .replace(/\{\{((?:nfl|mlb|nba|nhl)[^{}]*)\}\}/gi, (_, t) => season(t))
  .replace(/\{\{[^{}]*\}\}/g, '')
  .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
  .replace(/<[^>]*>|''+/g, '')
  .replace(/&ndash;/g, '–').replace(/&nbsp;/g, ' ')
  .trim();

// "Team (years)" lines. Loans and minor-league assignments (marked with an arrow) are left out.
export function parseTeams(wikitext) {
  const box = infobox(wikitext);
  const real = (line) => line && !/^(→|&rarr;)/.test(line);

  // NBA and others number them: years1 / team1.
  const numbered = [];
  for (let i = 1; box[`team${i}`]; i++) {
    const team = plain(box[`team${i}`]);
    const years = plain(box[`years${i}`] || '');
    if (real(team)) numbered.push(years ? `${team} (${years})` : team);
  }
  if (numbered.length) return numbered;

  // NFL and MLB keep a bulleted list, years already in parentheses.
  const list = box.past_teams || box.pastteams || box.teams || box.played_for || '';
  return list.replace(/\{\{\s*(?:plainlist|ubl|unbulleted list)\s*\|/i, '')
    .split(/\n\s*\*|<br\s*\/?>/i)
    .map((line) => plain(line.replace(/^\s*\*/, '')).replace(/\}\}$/, '').trim())
    .filter(real);
}
