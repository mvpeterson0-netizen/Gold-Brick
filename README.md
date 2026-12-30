# Gold Brick

A name game for four friends. Name a pro athlete whose first name starts with the first letter of the
last name before it. Michael Jordan, then James Harden, then Hakeem Olajuwon.

## Hosting

Cloudflare builds and publishes the app on every push to `main` (Workers & Pages → gold-brick → Settings → Build).

- Build command: `npm test`
- Deploy command: `bash scripts/deploy.sh`
- The build API token needs **Account → D1 → Edit**.

The address is `https://gold-brick.<your-name>.workers.dev`. The first person to create the game there
becomes the owner. Send each friend the address and their own code.

On iPhone, add the site to the Home Screen first and open it from the icon before typing a code.
Turn alerts only work that way.

## Rules as built

- Turns go in the order the names were entered. Each turn lasts 24 hours.
- Giving up or running out of time knocks you out of the round. The last player standing wins.
- The round also ends once everyone still in has laid 15 bricks. Most points that round wins; a tie goes to the rarest pick.
- The clock in the very first round starts after the first name.
- Lesser-known players score more points (monthly Wikipedia views). Points decide a round that reaches the turn limit.
- The owner sets the next round's leagues, players (everyone, active, retired), repeats and turns. Active means this season or last; for golf, a PGA Tour event in the past year.
- Waiting players get "Who would you pick?": one private check a turn, answered with a rough range of monthly page views.
- After a round, each person picks up to three favorites laid by someone else. The most votes renames the round; a tie goes to the rarest pick. Voting closes when everyone has voted or 24 hours after the first vote.
- A name can be used once per round. A wrong or unmatched name costs nothing but time.
- Close spelling counts. The app never suggests names.

## Player data

| League | Source |
|---|---|
| NFL | [nflverse](https://github.com/nflverse/nflverse-data) players file |
| MLB | [Chadwick Baseball Bureau register](https://github.com/chadwickbureau/register), Open Data Commons Attribution License |
| NBA | names from [nba_api](https://github.com/swar/nba_api), seasons from Wikidata |
| Golf activity | ESPN's public scoreboard (unofficial), refreshed on each publish |
| NHL | NHL.com career regular season records |
| PGA | [Wikidata](https://www.wikidata.org) entries that have a PGA Tour ID |

Except in golf, players need a regular season appearance. NFL careers that began before 1999 can't be checked and are all listed.

Seasons are first and last year, so gaps such as retirements don't show. Golfers show no years.
Check each source's terms before using this for more than a private game.
The player list loads on the first deploy and reloads when `scripts/build_players.py` or `data/refresh.txt` changes. A GitHub Action changes the latter every Tuesday; it can also be run by hand from the Actions tab.

## Working on it

```
npm install
npm test
npx wrangler d1 execute gold-brick --local --file schema.sql
python3 scripts/build_players.py            # needs: pip install nba_api
npx wrangler d1 execute gold-brick --local --file players.sql
npm run dev
```
