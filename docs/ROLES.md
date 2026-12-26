# The four roles

Every squad has one of each. A role that is taken cannot be chosen, switched to or assigned again in the same squad, and the server checks this.

| Role | Colour | Only this player can | Also responsible for |
| --- | --- | --- | --- |
| **The Boss**, commander | Gold | Send orders to the squad, buy hints with squad points, enter the final Core code | Watching mission progress, taking the squad selfie |
| **The Stalker**, scout and intelligence | Cyan | Pulse for clues to hidden QR codes (for rivals under the classic rules), see the missions at stations nobody has visited, mark a target on every squad phone | Their part of every squad challenge |
| **The Hacker**, puzzle specialist | Purple | Enter the squad's tries in code breakers, override the lock after a wrong answer, use cipher keys | Piecing together everyone's clues |
| **The Clutch**, support and recovery | Green | Heal, revive, run recovery missions, use medkits | The squad's health overview |

When a player is missing, or offline for three minutes, the others may take over their orders, hints, targets, answers, supplies and recovery
missions. Pulsing, healing, reviving and overriding are never taken over.

**Helping up.** Two squad mates who are checked in at the same place as a knocked-out player can press together to bring them back, without The Clutch.
The player who is down never has to move. A switch under **Rules** turns this off.

**Without a camera or location.** The Game Master can let anyone type station codes and play with QR codes only. Every role works that way, except
shooting. If shooting is on, The Boss needs a camera, or swaps roles before the start. Every squad has exactly one shooter, and swapping roles or
phones asks for a new equipment check.

**Hints.** The Boss sees the price before buying. A hint is paid once, only the own squad reads it, and it is paid back if a closure cancels the
challenge. Surprise events can have hints too, such as the kind of prop to look for.

## Which missions need whom

| For | Missions |
| --- | --- |
| Anyone, first one to finish | Courier route, local knowledge, open broadcast, supply drops |
| A particular role | Recovery mission (The Clutch) |
| The whole squad | Vault sums, minefield, blueprint, guard posts, cipher machine, logic gates, interrogation, getaway route, laser vault, code breaker, the Core. Each phone shows a different part. |

## Costs and limits

Set under **Rules**. A hint costs 30 points and shows one character of the answer, at most two per puzzle and never the whole answer. A recovery
mission gives 30 HP to each squad member at that place and finds a medkit, then takes four minutes to be ready again. A lock override takes two
minutes. Health belongs to each player. The Clutch sees the squad's total, but there is no shared pool.

## For developers

The database, saved matches and commands use the ids `gunner`, `scout`, `decoder` and `medic`, in that order. They must not change. Names, texts and
abilities are in `ROLE_INFO` in `src/shared/constants.ts`, and `SHOOTER` there decides who carries the camera shooter when a match switches it on. The artwork is in
`src/web/ui/role-art.tsx`. Matches saved by earlier versions load with their players, roles and scores: see `tests/unit/roles.test.ts`.
