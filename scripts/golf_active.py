#!/usr/bin/env python3
"""Write golf.sql: who has played a PGA Tour event lately, from ESPN's public (unofficial) scoreboard."""
import json
from datetime import date, timedelta

from build_players import get, normalize, quote, SUFFIXES

URL = "https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates={}"


def key(name):
    parts = normalize(name).split()
    while len(parts) > 2 and parts[-1] in SUFFIXES:
        parts.pop()
    return f'{parts[0]} {"".join(parts[1:])}' if len(parts) > 1 else None


def appearances(reply, today):
    """(name key, date) for every competitor in events that have started."""
    for event in reply.get("events", []):
        day = (event.get("date") or "")[:10]
        if not day or day > today.isoformat():
            continue
        for competition in event.get("competitions", []):
            for c in competition.get("competitors", []):
                athlete = c.get("athlete") or {}
                name = key(athlete.get("fullName") or athlete.get("displayName") or "")
                if name:
                    yield name, day


def main():
    today = date.today()
    cutoff = (today - timedelta(days=366)).isoformat()
    last = {}
    month = date(today.year - 1, today.month, 1)
    while month <= today:
        for name, day in appearances(json.loads(get(URL.format(month.strftime("%Y%m")))), today):
            if day >= cutoff and day > last.get(name, ""):
                last[name] = day
        month = (month + timedelta(days=32)).replace(day=1)
    # A year of tournaments has hundreds of golfers; far fewer means the feed changed.
    if len(last) < 150:
        raise SystemExit(f"only {len(last)} golfers found; keeping the old list")
    rows = sorted(last.items())
    with open("golf.sql", "w") as out:
        for i in range(0, len(rows), 200):
            out.write("INSERT INTO golf_active (name, last_played) VALUES\n")
            out.write(",\n".join(f"({quote(n)},{quote(d)})" for n, d in rows[i:i + 200]))
            out.write("\nON CONFLICT(name) DO UPDATE SET last_played=excluded.last_played WHERE last_played < excluded.last_played;\n")
    print(f"golf.sql: {len(rows)} golfers")


if __name__ == "__main__":
    main()
