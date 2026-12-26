# Testing

Version 2.0.0, checked on 26 December 2026 on one Linux computer with 4 processor cores. **No part of this was done with real phones, on a campus or on
the live server.** Four words are used with care:

- **Tested** means automated tests of the rules, the server and the database.
- **Browser-tested** means a real Chromium played it, with a made-up camera and made-up positions.
- **Simulated** means programs that act as phones, over real connections, far apart from what people do.
- **Verified on phones** means just that. Nothing is, yet. See the [rehearsal checklist](REHEARSAL_CHECKLIST.md).

## Checked automatically

| Check | Result |
| --- | --- |
| Rules, puzzles, scoring, privacy, capacities, events, readiness, server and database | 270 tests, all pass |
| The five problems reported in 1.5.0 | One test each in `regressions.test.ts`. All five fail on 1.5.0 and pass now |
| The server tests with a shared match, as on Vercel, and on PostgreSQL 16 | Shared: 19 pass, 1 does not apply there. PostgreSQL: 54 pass |
| A match saved by 1.5.0 in the middle of play, for both ways of running | Carries on with its scores, squads, time, cooldowns, badges and campus |
| Browser: six scenarios | All six pass, also at phone widths of 320, 360, 375, 390 and 412 pixels for the control bar |
| Going back to 1.5.0 with a 2.0 database and a running match | Worked by hand, once |

The browser scenarios are a classic match with shooting, the live location game, all ten kinds of challenge with real taps, the campus editor with drafts
and versions, an event day (camera refused, location withdrawn, override, golden QR, photo judged and taken back, emergency with a phone offline), and
the desk demo.

## Whole matches on the match clock

`npm run rehearse` plays a full 75-minute match with normal closures, seven QR codes for the pass and nothing injected: no pass is ever given. The squads are
programs with assumed habits: 50 to 170 seconds to walk, 10 to 110 to search, 40 to 95% of the time limit to solve, and 12, 22 or 35% of challenges
not solved in time, by level. **These are guesses, not measurements of people.** The figures are ranges over five repeatable matches.

| Squads, campus | Earned the pass | Passes with catch-ups | No pass | Given by hand | Finished the Core |
| --- | --- | --- | --- | --- | --- |
| 13, sample | 3–8 | 3–7 | 2–6 | 0 | 7–11 |
| 25, sample | 5–13 | 5–11 | 5–10 | 0 | 15–20 |
| 40 in two groups, sample | 10–19 | 10–17 | 9–14 | 0 | 26–31 |
| 25, Siruseri draft as if approved | 21–24 | 0 | 2–4 | 0 | 21–23 |

No reward was counted twice. The median pass came after 41 to 61 minutes, and a solved challenge took 2 to 2½ minutes. The busiest station held up to 32
people with 25 squads, and 52 with 40, against room for 16. That is a warning in the game, not a block, unless you switch it on under **Rules**.

## Simulated phones over real connections

`npm run simulate` starts a throwaway server of its own and keeps 100 or 160 connections open. The short runs press buttons all the time, far more
than people would, to find limits. They say nothing about how long an event lasts.

**Short runs, about 68 seconds each (99 with a restart), built-in database**

| Phones | Accepted / refused | Median, p95, p99 answer | Cut off | All back after | Emergency on all | Solved | Processor, memory | Data per phone and hour at this pace |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100, calm | 2726 / 3056 | 6, 57, 192 ms | 0 | – | 0.11 s | 87 | 37% of a core, 615 MB | 20.7 MB |
| 100, shooting on | 2866 / 1121 | 4, 93, 350 ms | 0 | – | 0.07 s | 74 | 31% of a core, 565 MB | 18.5 MB |
| 100, low data preset | 2621 / 3569 | 5, 37, 123 ms | 0 | – | 0.23 s | 85 | 36% of a core, 614 MB | 17.0 MB |
| 100, shooting, weak lines, burst, restart | 2023 / 590 | 2, 1079, 3176 ms | 179 | 4.3 s (5.5 s after the restart) | 0.08 s | 38 | 20% of a core, 405 MB | 13.2 MB |
| 100, burst, server killed | 2692 / 3140 | 4, 40, 526 ms | 200 | 0.6 s (2.5 s after the restart) | 0.04 s | 80 | 39% of a core, 448 MB | 23.4 MB |
| 160, calm | 4400 / 4596 | 44, 326, 642 ms | 0 | – | 0.33 s | 145 | 69% of a core, 606 MB | 27.8 MB |
| 160, shooting, weak lines, burst | 3237 / 942 | 14, 786, 3006 ms | 148 | 4.3 s | 0.12 s | 53 | 38% of a core, 564 MB | 17.3 MB |

Refusals in all seven runs together: too soon after another station 9,998, cooldown 3,378, not checked in there 1,032, not their spawn 764, match not live yet 603, too crowded to shoot 435, no valid check-in 278, station closed 179, paused 114, wrong stage of the Core 87, no-combat area 51, squad not complete there 27, finale has begun 24, answer lock 17, no clue left 9, lock jammed 8, reloading 6, knocked out 4. On weak lines, most of the slow answers are the made-up delay and the redial, not the server. No command was given up on in any run.

**Three whole events at human speed, 100 phones, normal rules, one emergency stop in the middle.** The clock allows 81 minutes with the walk to the
spawns. A match ends sooner when every finalist has finished the Core.

| | Weak lines | Low data preset | Two servers sharing PostgreSQL, as on Vercel |
| --- | --- | --- | --- |
| Lasted | 79 min | 73 min | 74 min |
| Accepted / refused | 52,782 / 657 | 44,848 / 655 | 56,688 / 686 |
| Median, p95, p99, slowest answer | 1.4, 13, 31, 4,446 ms | 1.4, 8, 14, 63 ms | 0.7, 7, 13, 104 ms |
| Commands given up on | 0 | 0 | 0 |
| Planned reconnects, as before Vercel's five minutes | – | – | 1,967 |
| Emergency on all phones | 0.07 s | 0.24 s | 0.32 s |
| Challenges solved, lost, counted twice | 148, 0, 0 | 148, 0, 0 | 144, 0, 0 |
| Passes earned by play, given by hand | 4, 0 | 2, 0 | 4, 0 |
| Processor and memory | 10% of a core, 445 MB | 9%, 409 MB | 4% each, 134 MB each |
| Data to each phone, per hour | 6.9 MB | 6.0 MB | 6.9 MB |
| Database traffic, each server | – | – | 192 MB read, 224 MB written |

Refusals in all three together: station closed 1,250, no clue left 646, not live yet 33, jammed 25, full health 21, wrong stage 10, too soon 8, paused 2,
cooldown 2, knocked out 1. **The few passes here say nothing about the difficulty.** These programs pick a station at random, closed and already solved ones
included, and never use a catch-up. The rehearsals above, where squads choose sensibly, are the ones to plan with.

“Refused” is the game saying no by its rules, for example during a cooldown. “Reconnected” counts phones cut off on purpose. In every run no confirmed
challenge was lost, none was counted twice and nothing failed to save. In each short run all squads scanned the golden QR in the same moment, and one was paid.
Nobody looked for it in the whole events: one squad met it by chance, in the first.

An earlier run showed one phone needing 20 seconds to come back after a burst of cut connections, because a hanging attempt was only given up then. It
now takes seven seconds at most, and the repeated run needed 4.3 seconds.

## Targets that only a rehearsal can confirm

| Target | On the computer | On phones |
| --- | --- | --- |
| A QR code reads within 3 seconds | The real reader, fed with generated pictures | Not measured |
| Back within 10 seconds after the network returns | 0.6 to 5.5 seconds | Not measured |
| Emergency stop on every connected phone within 2 seconds | 0.04 to 0.32 seconds | Not measured |

## Not checked yet

- Real Android phones and iPhones, their cameras, Safari, sunlight, distance and battery.
- Real positions, and the map with people walking.
- Mobile data on the campus, and movement between masts.
- A match on the live server with 2.0. With 1.5.0 there were 8 simulated phones for 35 seconds, and nothing longer.
- Whether people find the puzzles as hard as assumed.
- The Docker image, and Windows itself. The start script was read, not run there.

## Run the tests

```
npm ci
npm run check
npm run test:e2e
npm run rehearse -- --squads 25 --seeds 5
npm run simulate -- --squads 25                                    # also --shooter --weak --burst --restart --crash --low-data
npm run simulate -- --squads 25 --real                             # a whole event in real time, 81 minutes
TEST_DATABASE_URL=postgres://… npx vitest run tests/integration
TEST_SHARED=1 npx vitest run tests/integration/server.test.ts      # as on Vercel
```

Use an empty database for tests. Without `--url` the simulation cannot touch your data. **With `--url` it replaces the campus with the sample and clears
the lobby**, so never point it at a server that holds your real campus, and never at Vercel, whose
[rules do not allow load tests](https://vercel.com/docs/limits/fair-use-guidelines) without permission. The browser tests need Chromium once:
`npx playwright install chromium`.
