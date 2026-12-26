# Roadmap

The product context sets ten phases. Each ends with its automated tests passing before the next begins.

| # | Phase | Proven by |
| --- | --- | --- |
| 1 | Audit, architecture, foundation | [AUDIT.md](AUDIT.md), [ARCHITECTURE.md](ARCHITECTURE.md) |
| 2 | Players, squads, roles, lobby | `tests/unit/lobby.test.ts` |
| 3 | Database and realtime sync | `tests/integration/*.test.ts` |
| 4 | Campus map and QR checkpoints | `tests/unit/campus.test.ts` |
| 5 | Missions and puzzles | `tests/unit/missions.test.ts` |
| 6 | Camera shooter and target badges | `tests/unit/combat.test.ts`, `tests/e2e` |
| 7 | Combat, healing, recovery | `tests/unit/combat.test.ts` |
| 8 | Game Master dashboard | `tests/e2e` |
| 9 | Safe zone, supply drops, finale | `tests/unit/operations.test.ts` |
| 10 | Security, load, documentation, deployment | `scripts/simulate.ts`, `tests/unit/views.test.ts` |

## Version 2.0

All in the [release notes](RELEASE_NOTES.md). Proven by `tests/unit/regressions.test.ts` for the five reported problems, and by the closures, privacy,
qualification, readiness, capacity, events and full-match tests beside it.

## Needs people, not code

- Real floor plans, approved play zones and station positions.
- A choice of hosting, and sign-in to it.
- A rehearsal with real Android phones and iPhones on the campus network.

## Later, not promised

Native ARKit or ARCore tracking, WebXR, Bluetooth beacons, and more than one match at a time.
