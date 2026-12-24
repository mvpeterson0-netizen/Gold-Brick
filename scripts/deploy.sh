#!/usr/bin/env bash
# Cloudflare's deploy command: database, app, then the player list when it is missing or the loader changed.
set -euo pipefail
./scripts/connect-database.sh
npx wrangler d1 execute gold-brick --remote --file schema.sql --yes
npx wrangler deploy

version=$(sha256sum scripts/build_players.py | cut -c1-16)
loaded=$(npx wrangler d1 execute gold-brick --remote --json --command "SELECT value FROM settings WHERE key = 'players'" |
  node -e 'console.log(JSON.parse(require("fs").readFileSync(0))[0].results[0]?.value || "")')
if [ "$loaded" = "$version" ]; then echo "Player list is up to date."; exit 0; fi

python3 -m pip install --quiet nba_api
python3 scripts/build_players.py 2>&1 | tee players.log
npx wrangler d1 execute gold-brick --remote --file players.sql --yes
if grep -q "Missing leagues" players.log; then
  echo "Some leagues failed; the next deploy will try again."
else
  npx wrangler d1 execute gold-brick --remote --yes --command "INSERT OR REPLACE INTO settings (key, value) VALUES ('players', '$version')"
fi
