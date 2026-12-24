#!/usr/bin/env python3
"""Download player lists and write players.sql.

NFL  nflverse players file           MLB  Chadwick Baseball Bureau register
NBA  names from nba_api, years from Wikidata
NHL, PGA  Wikidata
"""
import csv, io, json, re, sys, time, unicodedata, urllib.parse, urllib.request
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


def nfl():
    text = get("https://github.com/nflverse/nflverse-data/releases/download/players/players.csv")
    for p in csv.DictReader(io.StringIO(text)):
        pid = p["gsis_id"] or p["esb_id"] or p["smart_id"]
        y1, y2 = year(p["rookie_season"]), year(p["last_season"])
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


def nba():
    from nba_api.stats.static import players
    try:
        years = {pid: (y1, y2) for pid, _, y1, y2 in wikidata("P3647", "National Basketball Association")}
    except Exception as error:
        print(f"NBA seasons unavailable: {error}", file=sys.stderr)
        incomplete.append("NBA seasons")
        years = {}
    for p in players.get_players():
        y1, y2 = years.get(str(p["id"]), (None, None))
        if p["is_active"]:
            y2 = date.today().year
        yield row("NBA", p["id"], p["full_name"], y1, y2)


def nhl():
    for pid, name, y1, y2 in wikidata("P3522", "National Hockey League"):
        yield row("NHL", pid, name or "", y1, y2)


def pga():
    for pid, name, _, _ in wikidata("P2811"):
        yield row("PGA", pid, name or "")


def quote(v):
    if v is None:
        return "NULL"
    if isinstance(v, int):
        return str(v)
    return "'" + v.replace("'", "''") + "'"


def main():
    wanted = sys.argv[1:] or ["nfl", "mlb", "nba", "nhl", "pga"]
    rows, failed = {}, []
    for league in wanted:
        try:
            found = [r for r in {"nfl": nfl, "mlb": mlb, "nba": nba, "nhl": nhl, "pga": pga}[league]() if r]
            if not found:
                raise RuntimeError("no players returned")
            for r in found:
                rows[r[:4]] = r
            print(f"{league.upper()}: {len(found)} names", file=sys.stderr)
        except Exception as error:
            failed.append(league.upper())
            print(f"{league.upper()} FAILED: {error}", file=sys.stderr)
    values = list(rows.values())
    with open("players.sql", "w") as out:
        for i in range(0, len(values), 200):
            out.write("INSERT INTO players (fi,li,league,pid,first,last,display,next,y1,y2) VALUES\n")
            out.write(",\n".join("(" + ",".join(map(quote, r)) + ")" for r in values[i:i + 200]) + UPSERT + ";\n")
    print(f"players.sql: {len(values)} rows", file=sys.stderr)
    if failed or incomplete:
        print("Missing leagues: " + ", ".join(failed + incomplete), file=sys.stderr)
    if not values:
        sys.exit(1)


if __name__ == "__main__":
    main()
