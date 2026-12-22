# Architecture

```
 phones (PWA)  ──┐                      ┌── engine: rules, no I/O
                 ├─ HTTPS + WebSocket ──┤
 Game Master  ───┘    one Node process  ├── match service: sessions, pushes, saves
                                        └── PostgreSQL, or embedded PGlite
```

## Choices

**One Node process owns the match.** A match has at most 100 players, so one process holds it in memory and applies commands one at a time.
That removes races: two squads claiming the last supply drop are simply handled in order. The cost is that a second server cannot share the load,
so run exactly one instance.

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
| Phone location, outdoors only | Opt-in and never required. A clear mismatch is refused and reported to the host. The coordinates are not stored. |
| Live target badge | Signed by the server and replaced every 15 seconds. |
| Printed target badge | Fixed code. Photos of it work, but only while its owner is checked in at the same zone as the Gunner. |

## Where native AR would fit

`fire` accepts a badge token and returns a result. A native ARKit or ARCore client could send the same command with a token read by its own tracker.
Nothing on the server would change.
