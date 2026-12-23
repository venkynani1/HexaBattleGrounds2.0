# Architecture

```
 phones (PWA)  ──┐                      ┌── engine: rules, no I/O
                 ├─ HTTPS + WebSocket ──┤
 Game Master  ───┘    one Node process  ├── match service: sessions, pushes, saves
                                        └── PostgreSQL, or embedded PGlite
```

## Choices

**One Node process owns the match, where that is possible.** A match has at most 100 players, so one process holds it in memory and applies commands
one at a time. That removes races: two squads claiming the last supply drop are simply handled in order. `MatchService` does this on a laptop or on
any always-on server.

**Several short-lived servers share it, where it is not.** On Vercel there may be several servers, and any of them can stop at any moment.
`SharedMatchService` keeps the match in one database row. To change anything, a server locks the row, reads it again if another server was ahead,
applies all its waiting commands and saves, in one transaction. Phones get an answer only once it is saved, so nothing confirmed is ever lost.
Servers with phones on them look for changes every 0.4 seconds, and whichever gets there first moves the clock on. If a server vanishes, the others
notice within 20 seconds and mark its phones offline unless they have already reconnected. The rules are the same engine in both cases.

The price is a few milliseconds per command, and that nothing works while the database is down, not even the emergency stop. A single server can
still stop play without its database.

**The engine is pure.** `src/server/engine` takes commands and a time, and changes plain state. It has no timers, sockets or database, so tests
play a 90-minute match in milliseconds and the rules can be read in one place.

**Phones are told, never asked.** A phone sends an intention ("I pressed fire and my camera saw this badge"). The server checks role, health, match
state, check-in, cooldown, ammunition and target, then decides. Each phone receives a view built for that player. Puzzle answers and other roles'
clues are not in it.

**One match clock.** Every deadline is stored in match time, which stops while paused. Pausing therefore needs no special handling anywhere else.

**State is saved as a snapshot plus an event log.** Both are written in one transaction, at most two seconds after a change, and at once for host
actions. If the server crashes, up to two seconds of play can be lost. On restart the match resumes from the snapshot, and the time spent down does
not count against players. After more than five minutes down it stays paused until the host resumes.

**PostgreSQL either way.** `DATABASE_URL` selects a real server. Without it the same SQL runs in PGlite, inside the process, for a one-laptop event.

**QR decoding uses ZXing in WebAssembly on every phone.** iPhones have no built-in web QR reader. One decoder everywhere means one behaviour to
test, and unlike jsQR it is still maintained.

## Evidence that a player is somewhere

| Evidence | Trust |
| --- | --- |
| Station QR scan | Main proof. Lasts five minutes. A photographed station code still works, so stations need occasional supervision. |
| Minimum time between stations | Stops one phone from replaying a folder of photos quickly, and removes any reason to run. |
| Phone location, outdoors only | A clear mismatch with a scan is refused and reported to the host. In the live location game it also places the player on the map. Phones can lie about it, so it never replaces a scan. Coordinates are not stored. |
| Live target badge | Signed by the server and replaced every 15 seconds. |
| Printed target badge | Fixed code. Photos of it work, but only while its owner is checked in at the same zone as the shooter. |

## Where native AR would fit

`fire` accepts a badge token and returns a result. A native ARKit or ARCore client could send the same command with a token read by its own tracker.
Nothing on the server would change.
