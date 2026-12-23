# Testing

Checked on 22 and 23 December 2026, on one Linux machine.

## Checked automatically

| Check | Result |
| --- | --- |
| Rules, puzzles, scoring, views, permissions, server and database | 155 tests pass. The server tests also pass on PostgreSQL 16. |
| Two servers sharing one match: roles, squads across both, seats claimed at once, repeated commands, a server that vanishes, a failed save | 11 tests pass, on both databases |
| Browser: four phones play all ten kinds of challenge with real taps | Passes in Chromium |
| Browser: one host and eight phones play a whole match, with the camera shooter switched on | Passes in Chromium. The camera picture is generated, but goes through the real QR reader. |
| Browser: the live location game with six phones: location refused and excused, rivals moving, a clue, a pass scanned by the host's camera, a final for one squad | Passes in Chromium with made-up positions |
| Browser: build a campus, upload a plan, make missions, print | Passes in Chromium |
| 40 squads (160 simulated players) for a minute, over two servers sharing PostgreSQL, 45 stations with 5 challenges each | 9,729 actions, 99% answered within 114 ms, no drops or failed saves, all 160 on every phone's map, about 32 MB per phone and hour |
| Version 1.4.0 with 35 squads, each phone reconnecting every 30 seconds | 7,618 actions, 99% answered within 162 ms, 280 reconnections. 5 actions were cut off by a reconnection. The app repeats those by itself; the simulated players do not. |
| Server killed and restarted | A finished match was intact. A separate test resumes a running match after a normal stop. |

The simulated players ran on the same machine as the server. This says the server is fast enough. It says nothing about Wi-Fi.

## Not checked yet

- Real Android phones and iPhones, their cameras, and Safari.
- Real positions: how exact phones are around your buildings, and the zone and map with people walking.
- Taking the squad selfie with a real phone camera, and what LinkedIn does with the shared post and pictures.
- More than 160 players, and more than 8 on the live server.
- Poster scanning distance, in real light and while people move.
- Campus Wi-Fi or mobile data, and movement between access points.
- A full match on the live server, and the Docker image.
- Battery use over a full match, and the game on a real campus.

## Rehearsal before an event

Use at least two Android phones and two iPhones, one of them old, over the real address and the campus network.

| Try | Pass when |
| --- | --- |
| Join by QR, then lock and unlock the phone | It comes back to the same place within ten seconds |
| Scan each poster | It reads within three seconds from about an arm's length |
| Play each kind of challenge with four people | Everyone understands their part without help. Note how long each takes. |
| Walk between buildings | The game reconnects by itself |
| Turn mobile data off and on during a mission | Nothing is lost or counted twice |
| Emergency stop | Every screen turns red within two seconds |
| Restart the server in mid-match | The match resumes, and phones reconnect |
| Play for 75 minutes | Phones stay usable. Note the battery used. |
| All players online together | No "Reconnecting" across many phones |

## On the live server (Vercel and Neon), 22 December 2026

Checked: the pages open without a login wall, the host password works, the database answers, and 8 simulated phones joined and played for about
35 seconds. The Game Master then paused and ended that match, so a full match, the finale, and reconnecting when Vercel closes a connection
after five minutes are **not yet checked there**. They are checked on one computer, with two servers sharing a match.
Do not run large simulations against Vercel: its fair-use rules do not allow load tests.

## Run the tests

```
npm run check
npm run test:e2e
TEST_DATABASE_URL=postgres://… npx vitest run tests/integration
TEST_SHARED=1 npx vitest run tests/integration/server.test.ts   # as on Vercel
HOST_PASSWORD=… npm run simulate -- --url https://… --squads 35 --seconds 60
```

Use an empty database for tests. **The simulation replaces the campus with the sample and clears the lobby**, so never run it on a server that holds
your real campus. Add `--keep-campus` to play on the campus that is already there. For a server that is not on your own computer, add `--yes`. The browser tests need Chromium once:
`npx playwright install chromium`.
