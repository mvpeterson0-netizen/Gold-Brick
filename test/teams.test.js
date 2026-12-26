import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTeams } from '../src/teams.js';

// Trimmed from the real pages (2026-12-26).
test('NFL list, including a current team', () => {
  assert.deepEqual(parseTeams(`{{Infobox NFL biography
| current_team = Los Angeles Rams
| past_teams =
* [[Green Bay Packers]] ({{NFL Year|2014|2021}})
* [[New York Jets]] ({{NFL Year|2024}})
* [[Los Angeles Rams]] ({{NFL Year|2025}}–present)
| status = DFR
}}`), ['Green Bay Packers (2014–2021)', 'New York Jets (2024)', 'Los Angeles Rams (2025–present)']);
});

test('MLB list with split stints and renamed teams', () => {
  assert.deepEqual(parseTeams(`{{Infobox baseball biography
|teams= 
* [[New York Mets]] ({{mlby|1966}}, {{mlby|1968}}–{{mlby|1971}})
* [[Los Angeles Angels|California Angels]] ({{mlby|1972}}–{{mlby|1979}})
|awards=
* x
}}`), ['New York Mets (1966, 1968–1971)', 'California Angels (1972–1979)']);
});

test('NBA numbered teams', () => {
  assert.deepEqual(parseTeams(`{{Infobox basketball biography
| years1 = {{nbay|1984|start}}–{{nbay|2000|end}}
| team1 = [[Houston Rockets]]
| years2 = {{nbay|2001|full=y}}
| team2 = [[Toronto Raptors]]
| years3 = {{nbay|2025|end}}–present
| team3 = [[Cleveland Cavaliers]]
}}`), ['Houston Rockets (1984–2001)', 'Toronto Raptors (2001–02)', 'Cleveland Cavaliers (2026–present)']);
});

test('no box, no teams', () => assert.deepEqual(parseTeams('Just words.'), []));
