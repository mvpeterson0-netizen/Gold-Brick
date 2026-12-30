CREATE TABLE IF NOT EXISTS game (id INTEGER PRIMARY KEY, state TEXT NOT NULL, version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS seats (player_id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS rounds (round INTEGER PRIMARY KEY, ended_at INTEGER NOT NULL, winner INTEGER NOT NULL, wall TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pushes (endpoint TEXT PRIMARY KEY, player_id INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- One index only (the primary key), to stay inside the free daily write limit when loading.
CREATE TABLE IF NOT EXISTS players (
  fi TEXT NOT NULL, li TEXT NOT NULL, league TEXT NOT NULL, pid TEXT NOT NULL,
  first TEXT NOT NULL, last TEXT NOT NULL, display TEXT NOT NULL, next TEXT NOT NULL,
  y1 INTEGER, y2 INTEGER,
  PRIMARY KEY (fi, li, league, pid)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS golf_active (name TEXT PRIMARY KEY, last_played TEXT NOT NULL);
-- "Who would you pick?" checks. Private to the player who made them.
CREATE TABLE IF NOT EXISTS peeks (turn TEXT NOT NULL, player_id INTEGER NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, lo INTEGER NOT NULL, hi INTEGER NOT NULL, PRIMARY KEY (turn, player_id, key));
CREATE INDEX IF NOT EXISTS peeks_key ON peeks (key);
-- Favourite picks after a round. One ballot each, and it can't be changed.
CREATE TABLE IF NOT EXISTS votes (round INTEGER NOT NULL, player_id INTEGER NOT NULL, picks TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (round, player_id));
