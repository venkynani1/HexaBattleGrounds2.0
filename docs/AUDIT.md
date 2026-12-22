# Repository audit

Audited at commit `3b0a87e` (branch `master`), before any new work.

## What was there

| Path | What it is |
| --- | --- |
| `office-shadows/server.js` | 137-line Node HTTP server. All rules, one JSON file for storage, `POST /game` polled every 1.5 s. |
| `office-shadows/index.html` | One page for both players and host: inline script, QR reading through a bundled copy of jsQR. |
| `office-shadows/test.js` | A rules simulation of 100 participants in 25 squads. It passes. |
| `office-shadows/QRCode`, `jsQR.js` | Vendored QR generator and decoder (MIT and Apache 2.0). |
| `office-shadows-pilot.zip` | The same files again, plus a `.gitignore` that was missing from the repository. |

There was no code from the original HexaBattleGrounds project, and this project still has none.

## Problems found in the pilot

1. **Puzzle answers can be computed on the phone.** Answers derive from the squad code and station number, and the browser knows both.
2. **Opponents' badges never change.** One photo of a badge can be used for the whole match.
3. **The host PIN can be guessed.** There is no limit on attempts, and the PIN travels with every request.
4. **No race protection for the save file, no history and no audit log.** One JSON file is rewritten on each action.
5. **Polling.** Each of 100 phones asks for everything every 1.5 s and rebuilds the whole page, which discards focus.
6. **A missed shot costs nothing**, because ammunition is only spent on a valid hit.
7. **Healing does not work on knocked-out teammates**, so the Medic cannot revive.
8. **The campus is six text labels.** No buildings, floors, zones, restricted areas or map.
9. **No emergency stop, supply drops, inventory, loot, timed challenges or surprise events.**
10. **Validation gaps.** Missing fields surface as raw JavaScript errors.

## What was kept

The pilot moved to `legacy/pilot/` unchanged and still runs with `node server.js`. Its rule values, role design, "first station hosts the finale"
idea, stationary-play rules, honest limits and 100-person simulation all carried over. Its code did not: the new application is written from scratch.
