# Gold Brick

A name game for four friends. Name a pro athlete whose first name starts with the first letter of the
last name before it. Michael Jordan, then James Harden, then Hakeem Olajuwon.

## Put it online (one time)

1. Create a free account at https://dash.cloudflare.com and open **Workers & Pages** once, so your
   account gets its `workers.dev` address.
2. Create an API token (My Profile → API Tokens → Create Token). Use the **Edit Cloudflare Workers**
   template and add the permission **Account → D1 → Edit**.
3. Copy your **Account ID** (shown on the Workers & Pages page).
4. In this GitHub repo: Settings → Secrets and variables → Actions → New repository secret. Add
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
5. Actions tab → **Deploy** → Run workflow. It builds the database, publishes the app and loads players.
6. Open the address printed by the Deploy step (`https://gold-brick.<your-name>.workers.dev`)
   **right away** and create the game. The first person to do this becomes the owner.
7. Send each friend the address and their own code.

On iPhone, add the site to the Home Screen first and open it from the icon before typing a code.
Turn alerts only work that way.

## Rules as built

- Turns go in the order the names were entered. Each turn lasts 24 hours.
- Giving up or running out of time knocks you out of the round. The last player standing wins.
- The clock in the very first round starts after the first name.
- A name can be used once per round. A wrong or unmatched name costs nothing but time.
- Close spelling counts. The app never suggests names.

## Player data

| League | Source |
|---|---|
| NFL | [nflverse](https://github.com/nflverse/nflverse-data) players file |
| MLB | [Chadwick Baseball Bureau register](https://github.com/chadwickbureau/register), Open Data Commons Attribution License |
| NBA | names from [nba_api](https://github.com/swar/nba_api), seasons from Wikidata |
| NHL, PGA | [Wikidata](https://www.wikidata.org) entries that have an NHL.com or PGA Tour ID |

Seasons are first and last year, so gaps such as retirements don't show. Golfers show no years.
Check each source's terms before using this for more than a private game.
The player list refreshes every Tuesday (Actions → **Refresh players** to do it now).

## Working on it

```
npm install
npm test
npx wrangler d1 execute gold-brick --local --file schema.sql
python3 scripts/build_players.py            # needs: pip install nba_api
npx wrangler d1 execute gold-brick --local --file players.sql
npm run dev
```
