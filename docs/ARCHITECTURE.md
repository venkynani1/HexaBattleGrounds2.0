# Architecture

```
 phones (PWA)  ──┐                      ┌── engine: rules, no I/O
                 ├─ HTTPS + WebSocket ──┤
 Game Master  ───┘    one Node process  ├── match service: sessions, pushes, saves
                                        └── PostgreSQL, or embedded PGlite
```

## Choices

**One Node process owns the match, where that is possible.** A match has at most 160 players, so one process holds it in memory and applies commands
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

**Updates carry only what changed.** A view is split into sections, and only changed ones are sent. The list of people goes out in full once, and then
only the changed fields of each person, every three seconds or as slowly as the rules say. A phone that reconnects always gets everything again.
Every command has an id, so a repeated one is answered from memory and never counts twice. Phones redial after half a second to five seconds, with
some chance in it so that they do not all come at once, and give up a try that hangs after seven seconds.

**One order for things that happen at once.** An answer that arrives on its deadline counts. A station closes exactly on time. When a closure and a
deadline meet, the closure wins, because it costs the squad nothing. Closures that a slow server notices late are still applied at their own time.

**Every random choice can be repeated.** Puzzles, spawns and events come from one secret seed per match, plus the squad, the station and the attempt. The
seed never leaves the server.

**The campus has drafts and versions.** Players only ever get the current campus. Making a draft current, restoring a version and saving all keep the one
before, with its station codes. A match keeps the campus it started with.

**One match clock.** Every deadline is stored in match time, which stops while paused. Pausing therefore needs no special handling anywhere else.

**State is saved as a snapshot plus an event log.** Both are written in one transaction. Whatever a player would be angry to lose, such as a scan, a
solved challenge, a pass or a reward, is on disk before the phone hears that it counted. Host actions too. The rest, such as positions and healing,
follows within two seconds, and that is all a crash can lose. On restart the match resumes from the snapshot, and the time spent down does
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
