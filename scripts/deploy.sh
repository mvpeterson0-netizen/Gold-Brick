#!/usr/bin/env bash
# Cloudflare's deploy command: database, app, then the player list when it is missing, the loader changed or a refresh is due.
set -euo pipefail
./scripts/connect-database.sh
npx wrangler d1 execute gold-brick --remote --file schema.sql --yes
npx wrangler deploy

# Refreshed on every publish. A failure keeps the old list and doesn't stop the publish.
if python3 scripts/golf_active.py; then
  npx wrangler d1 execute gold-brick --remote --file golf.sql --yes
else
  echo "Golf activity list not refreshed."
fi

version=$(cat scripts/build_players.py data/refresh.txt | sha256sum | cut -c1-16)
loaded=$(npx wrangler d1 execute gold-brick --remote --json --command "SELECT value FROM settings WHERE key = 'players'" |
  node -e 'console.log(JSON.parse(require("fs").readFileSync(0))[0].results[0]?.value || "")')
if [ "$loaded" = "$version" ]; then echo "Player list is up to date."; exit 0; fi

python3 -m pip install --quiet nba_api
# One read of the whole table, so that names no longer listed can be deleted cheaply.
npx wrangler d1 execute gold-brick --remote --json --command "SELECT fi, li, league, pid FROM players" > saved.json
python3 scripts/build_players.py 2>&1 | tee players.log
npx wrangler d1 execute gold-brick --remote --file players.sql --yes
if grep -q "Missing leagues" players.log; then
  echo "Some leagues failed; the next deploy will try again."
else
  npx wrangler d1 execute gold-brick --remote --yes --command "INSERT OR REPLACE INTO settings (key, value) VALUES ('players', '$version')"
fi
