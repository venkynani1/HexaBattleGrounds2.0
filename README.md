# OFFICE SHADOWS

A squad game played on a real campus with employees' own phones. Up to 40 squads of four walk between QR stations, crack challenges
together, watch their rivals on the map, and meet at the Core for the finale. A Game Master runs everything from a browser.

Players walk. The game never asks anyone to run or to enter a restricted area, and the host can stop every phone with one button.

## Start it

You need [Node.js](https://nodejs.org) 22.12 or newer.

- **Windows:** double-click `start.cmd`.
- **Mac or Linux:** run `./start.sh`.

The window prints the addresses and a host password. Players use `/`, the Game Master uses `/host`. To try everything at once, play the
[ten-minute desk demo](docs/DESK_DEMO.md).

Phone cameras only work over HTTPS, so phones need one more step: see [Deployment](docs/DEPLOYMENT.md).

## What is in it

| Area | Included |
| --- | --- |
| Players | Join by code or QR, nickname only, squads of four, one role each, reconnect, move to a new phone |
| Roles | [The Boss, The Stalker, The Hacker, The Clutch](docs/ROLES.md), each with their own actions and private clues |
| Live location | [A map of people only, hidden QR codes, a pass after seven, health lost outside the zone](docs/LOCATION_GAME.md) |
| Memories | An optional squad selfie before the match. Afterwards a memory card and a ready-made LinkedIn post for each player |
| Surprise events | Golden QR, prop photos judged in order, squad sync, mystery landmark, coded transmission, control zone, supply drops |
| Challenges | Vault sums, minefield, blueprint, guard posts, cipher machine, logic gates, interrogation, getaway route, laser vault and code breaker, at three hard levels, plus courier routes and your own questions. Made fresh for each squad and checked on the server |
| Health | Lost for failed challenges, wrong answers and standing outside the zone. Healing, revival and recovery |
| Match | Deployment, shrinking zones, supply drops, special events, Core finale, results |
| Game Master | Live overview with what needs attention, emergency stop with confirmations, phone readiness, capacities, photo judging, insights, campus drafts and versions, mission editor, low-ink posters, rule presets, history, CSV |
| Server | One authority for every rule, saved to PostgreSQL or a built-in database, resumes after a restart. Runs on a laptop, a server, or Vercel |

The camera shooter is off. A switch under **Rules** brings it back: it draws over the camera picture and locks on to a QR badge.
It does not recognise people or track them in 3D.

## Status

This is version 2.0.0. See the [release notes](docs/RELEASE_NOTES.md). Automated tests cover the rules, the server and the browser apps. **It has not yet
been played on real phones or on a campus.** Read [Testing](docs/TESTING.md) for what was checked, and do the
[campus rehearsal](docs/REHEARSAL_CHECKLIST.md) before an event.

## Guides

- [Running a match](docs/OPERATOR_GUIDE.md), the runbook for the Game Master
- [Ten-minute desk demo](docs/DESK_DEMO.md) and [campus rehearsal checklist](docs/REHEARSAL_CHECKLIST.md)
- [The live location game](docs/LOCATION_GAME.md)
- [The four roles](docs/ROLES.md)
- [Deployment](docs/DEPLOYMENT.md): hosting, HTTPS, settings and costs
- [Privacy notes](docs/PRIVACY.md)
- [Release notes](docs/RELEASE_NOTES.md) and [going back to an earlier version](docs/ROLLBACK.md)
- [Testing](docs/TESTING.md)
- [Architecture](docs/ARCHITECTURE.md), [roadmap](docs/ROADMAP.md) and the [audit of the first version](docs/AUDIT.md)

## Develop

```
npm install
npm run dev        # server and pages, reloading on change
npm run check      # types, lint, tests, build
npm run test:e2e   # browser tests, after a build
npm run rehearse   # whole matches on the match clock, in seconds
npm run simulate   # simulated phones against a throwaway server
npm run zip        # release/office-shadows.zip
```

The first pilot is kept, unchanged, in `legacy/`. The game does not use it.

## Credits

All code, icons and text here were made for this project. Fonts: Barlow and Barlow Condensed (SIL Open Font License). QR reading: zxing-cpp through
zxing-wasm. Other libraries are listed in `package.json`.
