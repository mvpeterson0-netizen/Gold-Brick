#!/usr/bin/env python3
"""Download player lists and write players.sql.

Only players who appeared in a regular season game, as far as each source shows.

NFL  nflverse players file; rookies of 1999 on need a recorded appearance
MLB  Chadwick Baseball Bureau register
NBA  names from nba_api, years from Wikidata, minus NBA.com's never-played flag
NHL  NHL.com career regular season records
PGA  Wikidata (not yet limited to golfers who have played)
"""
import csv, io, json, re, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
from datetime import date

AGENT = {"User-Agent": "gold-brick-game/1.0 (private friends game)"}
SUFFIXES = {"jr", "sr", "ii", "iii", "iv", "v"}
# Only new or changed rows are written, which keeps reloads inside D1's daily write limit.
UPSERT = """
ON CONFLICT(fi,li,league,pid) DO UPDATE SET
  first=excluded.first, last=excluded.last, display=excluded.display, next=excluded.next,
  y1=COALESCE(excluded.y1, y1), y2=COALESCE(excluded.y2, y2)
WHERE display IS NOT excluded.display OR next IS NOT excluded.next
  OR y1 IS NOT COALESCE(excluded.y1, y1) OR y2 IS NOT COALESCE(excluded.y2, y2)"""
wikidata_last = -65.0
incomplete = []


def get(url, accept=None):
    headers = dict(AGENT)
    if accept:
        headers["Accept"] = accept
    # Wikidata can rate-limit to one request a minute, so space its requests out.
    wikidata_host = url.startswith("https://query.wikidata.org/")
    for attempt in range(4):
        if wikidata_host:
            global wikidata_last
            time.sleep(max(0, wikidata_last + 65 - time.monotonic()))
            wikidata_last = time.monotonic()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=180) as reply:
                return reply.read().decode("utf-8")
        except Exception:
            if attempt == 3:
                raise
            time.sleep(10 * (attempt + 1))


def normalize(text):
    text = unicodedata.normalize("NFD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    text = re.sub(r"[-\u2010-\u2015]", "", text)
    text = re.sub(r"[^a-z0-9 ]", "", text)
    return " ".join(text.split())


def row(league, pid, name, y1=None, y2=None):
    words = name.split()
    parts = normalize(name).split()
    while len(parts) > 2 and parts[-1] in SUFFIXES:
        parts.pop()
        words.pop()
    if len(parts) < 2 or len(words) < 2:
        return None
    first, last = parts[0], "".join(parts[1:])
    # The next player's letter comes from the last name as written ("St. Brown" gives S).
    last_name = normalize(" ".join(words[1:]))
    if not last_name or not first[0].isalpha() or not last_name[0].isalpha():
        return None
    return (first[0], last[0], league, str(pid), first, last, name.strip(), last_name[0].upper(), y1, y2)


def year(value):
    try:
        return int(str(value)[:4])
    except ValueError:
        return None


NFLVERSE = "https://github.com/nflverse/nflverse-data/releases/download/"
# Weekly stats start here, so earlier careers can't be checked and are all kept.
NFL_CHECKED_FROM = 1999


def nflverse(path):
    return csv.DictReader(io.StringIO(get(NFLVERSE + path)))


def nfl_appearances():
    """gsis and PFR ids with a regular season appearance in stats, snap counts or draft records."""
    gsis, pfr = set(), set()
    today = date.today()
    # A season starts in September. Its files may not be there for the first days.
    season = today.year - (0 if today.month >= 9 else 1)
    for y in range(NFL_CHECKED_FROM, season + 1):
        try:
            gsis.update(r["player_id"] for r in nflverse(f"stats_player/stats_player_reg_{y}.csv"))
            if y >= 2012:
                pfr.update(r["pfr_player_id"] for r in nflverse(f"snap_counts/snap_counts_{y}.csv") if r["game_type"] == "REG")
        except urllib.error.HTTPError as error:
            if not (error.code == 404 and y == today.year and today.month == 9):
                raise
    for r in nflverse("draft_picks/draft_picks.csv"):
        if r["games"] not in ("", "NA", "0"):
            gsis.add(r["gsis_id"])
            pfr.add(r["pfr_player_id"])
    return gsis - {"", "NA"}, pfr - {"", "NA"}


def nfl():
    gsis, pfr = nfl_appearances()
    for p in nflverse("players/players.csv"):
        pid = p["gsis_id"] or p["esb_id"] or p["smart_id"]
        y1, y2 = year(p["rookie_season"]), year(p["last_season"])
        if y1 and y1 >= NFL_CHECKED_FROM and p["gsis_id"] not in gsis and p["pfr_id"] not in pfr:
            continue
        yield row("NFL", pid, p["display_name"], y1, y2)
        nickname = f'{p["football_name"]} {p["last_name"]}'
        if p["football_name"] and normalize(nickname) != normalize(p["display_name"]):
            yield row("NFL", pid + "-n", nickname, y1, y2)


def mlb():
    base = "https://raw.githubusercontent.com/chadwickbureau/register/master/data/people-{}.csv"
    for part in "0123456789abcdef":
        for p in csv.DictReader(io.StringIO(get(base.format(part)))):
            if p["mlb_played_first"]:
                name = " ".join(x for x in (p["name_first"], p["name_last"], p["name_suffix"]) if x)
                yield row("MLB", p["key_person"], name, year(p["mlb_played_first"]), year(p["mlb_played_last"]))


def wikidata(id_property, league_name=None):
    """People holding a league's player ID, with first and last year on that league's teams."""
    years = ""
    if league_name:
        years = f"""
  OPTIONAL {{
    ?p p:P54 ?m . ?m ps:P54 ?team . ?team wdt:P118 ?lg . ?lg rdfs:label "{league_name}"@en .
    OPTIONAL {{ ?m pq:P580 ?start }} OPTIONAL {{ ?m pq:P582 ?end }}
    BIND(IF(BOUND(?start) && !BOUND(?end), 1, 0) AS ?open)
  }}"""
    query = f"""SELECT ?id (SAMPLE(?n) AS ?name) (MIN(YEAR(?start)) AS ?y1) (MAX(YEAR(?end)) AS ?y2) (MAX(?open) AS ?now) WHERE {{
  ?p wdt:{id_property} ?id .
  ?p rdfs:label ?n . FILTER(LANG(?n) = "en" || LANG(?n) = "mul"){years}
}} GROUP BY ?id"""
    url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": query})
    for b in json.loads(get(url, "application/sparql-results+json"))["results"]["bindings"]:
        value = lambda key: b.get(key, {}).get("value")
        y1 = year(value("y1") or "")
        y2 = date.today().year if value("now") == "1" else year(value("y2") or "")
        yield value("id"), value("name"), y1, y2


# NBA.com's never-played list on 2026-12-30, used when the live check doesn't answer.
NBA_NEVER_PLAYED = {986, 76451, 77266, 201987, 202067, 202364, 1629341, 1641945, 1642379,
                    1642850, 1643519, 1643539, 1643563, 1643573, 1643593}


def never_played_nba():
    season = date.today().year - (0 if date.today().month >= 10 else 1)
    url = ("https://stats.nba.com/stats/commonallplayers?LeagueID=00&IsOnlyCurrentSeason=0"
           f"&Season={season}-{(season + 1) % 100:02d}")
    headers = {"User-Agent": "Mozilla/5.0", "Referer": "https://www.nba.com/", "Origin": "https://www.nba.com"}
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as reply:
            result = json.load(reply)["resultSets"][0]
        pid, flag = (result["headers"].index(h) for h in ("PERSON_ID", "GAMES_PLAYED_FLAG"))
        return {r[pid] for r in result["rowSet"] if r[flag] == "N"}
    except Exception as error:
        print(f"NBA never-played check unavailable, using the saved list: {error}", file=sys.stderr)
        return NBA_NEVER_PLAYED


def nba():
    from nba_api.stats.static import players
    try:
        years = {pid: (y1, y2) for pid, _, y1, y2 in wikidata("P3647", "National Basketball Association")}
    except Exception as error:
        print(f"NBA seasons unavailable: {error}", file=sys.stderr)
        incomplete.append("NBA seasons")
        years = {}
    never = never_played_nba()
    for p in players.get_players():
        if p["id"] in never:
            continue
        y1, y2 = years.get(str(p["id"]), (None, None))
        if p["is_active"]:
            y2 = date.today().year
        yield row("NBA", p["id"], p["full_name"], y1, y2)


def nhl_records(path):
    """Every row of an NHL.com records table. The server sends at most 1,000 at a time."""
    start, total = 0, 1
    while start < total:
        url = f"https://records.nhl.com/site/api/{path}&sort=id&start={start}&limit=1000"
        reply = json.loads(get(url))
        total = reply["total"]
        if not reply["data"]:
            raise RuntimeError(f"NHL records stopped at {start} of {total}")
        start += len(reply["data"])
        yield from reply["data"]


def nhl():
    careers = {}
    for path in ("skater-career-scoring-regular-season?", "goalie-career-stats?cayenneExp=gameTypeId%3D2"):
        for p in nhl_records(path):
            if not p["gamesPlayed"]:
                continue
            first, last = year(p["firstSeasonForGameType"]), year(str(p["lastSeasonForGameType"])[4:])
            old = careers.get(p["playerId"])
            if old:
                first, last = min(first, old[1]), max(last, old[2])
            careers[p["playerId"]] = (f'{p["firstName"]} {p["lastName"]}', first, last)
    for pid, (name, y1, y2) in careers.items():
        yield row("NHL", pid, name, y1, y2)


def pga():
    for pid, name, _, _ in wikidata("P2811"):
        yield row("PGA", pid, name or "")


# Fewer names than this means a source broke, so nothing is removed for that league.
FEWEST = {"NFL": 15000, "MLB": 18000, "NBA": 4500, "NHL": 7000}


def removals(league, pids, saved):
    """Delete this league's saved names that are no longer listed, one row at a time by primary key.

    A DELETE that filters on league and pid alone reads the whole table every time.
    """
    listed = set(pids)
    for r in saved:
        if r["league"] == league and r["pid"] not in listed:
            where = " AND ".join(f"{k}={quote(r[k])}" for k in ("fi", "li", "league", "pid"))
            yield f"DELETE FROM players WHERE {where};\n"


def saved_players():
    """The keys already in the database, as deploy.sh saved them. Without the file, nothing is removed."""
    try:
        with open("saved.json") as f:
            return json.load(f)[0]["results"]
    except (OSError, ValueError, LookupError) as error:
        print(f"Saved list unavailable, so nothing is removed: {error}", file=sys.stderr)
        incomplete.append("removals")
        return []


def quote(v):
    if v is None:
        return "NULL"
    if isinstance(v, int):
        return str(v)
    return "'" + v.replace("'", "''") + "'"


def main():
    wanted = sys.argv[1:] or ["nfl", "mlb", "nba", "nhl", "pga"]
    rows, failed, checked = {}, [], {}
    for league in wanted:
        try:
            found = [r for r in {"nfl": nfl, "mlb": mlb, "nba": nba, "nhl": nhl, "pga": pga}[league]() if r]
            if not found:
                raise RuntimeError("no players returned")
            for r in found:
                rows[r[:4]] = r
            if league == "pga":
                pass  # golf is not filtered yet, so nothing is removed
            elif len(found) >= FEWEST[league.upper()]:
                checked[league.upper()] = [r[3] for r in found]
            else:
                incomplete.append(f"{league.upper()} (too few to remove any)")
            print(f"{league.upper()}: {len(found)} names", file=sys.stderr)
        except Exception as error:
            failed.append(league.upper())
            print(f"{league.upper()} FAILED: {error}", file=sys.stderr)
    values = list(rows.values())
    saved = saved_players() if checked else []
    with open("players.sql", "w") as out:
        for i in range(0, len(values), 200):
            out.write("INSERT INTO players (fi,li,league,pid,first,last,display,next,y1,y2) VALUES\n")
            out.write(",\n".join("(" + ",".join(map(quote, r)) + ")" for r in values[i:i + 200]) + UPSERT + ";\n")
        for league, pids in checked.items():
            out.writelines(removals(league, pids, saved))
    print(f"players.sql: {len(values)} rows", file=sys.stderr)
    if failed or incomplete:
        print("Missing leagues: " + ", ".join(failed + incomplete), file=sys.stderr)
    if not values:
        sys.exit(1)


if __name__ == "__main__":
    main()
