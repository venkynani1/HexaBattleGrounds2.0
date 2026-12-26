# Release notes

## 2.0.0, 26 December 2026

Not deployed yet. The live game is still 1.5.0. Upgrading needs no manual steps: the database gets one more migration, and a match that 1.5.0 has saved,
even a running one, carries on. [Going back](ROLLBACK.md) works too.

**Fixed**

- A station that closes no longer punishes a squad for a challenge it cannot finish. The challenge ends without any loss, and a challenge that would not
  fit before the closure does not start.
- A player who turns location off disappears from every phone and from the server at once. Old positions are deleted after two minutes.
- A squad that can no longer reach seven QR codes gets catch-up challenges, exactly as many as it is missing. You see the risk before it happens.
- A full match starts only when every phone is ready. Going without some needs a reason, and gives each of them a way to play.
- Squads are spread over spawns by how many people fit, in groups if needed.

**New for the organiser**

- Campus drafts, a checklist for approvals, earlier versions with their poster codes, and a private Siruseri draft with 26 proposed stations, all off.
- A live overview with what needs attention and what to do, a squad drawer, insights per challenge, a searchable log.
- Six surprise events with planning, limits, hints and calling off. Photos are judged in the order they arrived.
- Low-ink posters, four or six per page, a host inventory, an answer sheet and a cost estimate.
- Presets: **Siruseri event**, **Siruseri event, low data**, **Full match defaults**, **Practice defaults**.
- The emergency stop counts who has confirmed it and names everyone it did not reach.

**New for players**

- An equipment check, a clear offline message, and ways to play without a camera or location.
- Challenges of three to five minutes that say exactly when their time starts. Hint prices before you buy.
- The camera shooter, if switched on, shows a steady lock, reload progress, and why a shot missed. Two squad mates can help a third one up.

**Under the hood**

- Progress is saved before a phone hears that it counted. Before, a crash could lose up to two seconds of it.
- About 30% less data than in 1.5.0's way of sending positions, in a busy test. The low data preset saves another 13% over a whole event.
- Tools: `npm run rehearse` plays whole matches on the match clock, and `npm run simulate` runs its own throwaway server.

**Changed settings**

- `PHOTO_HOURS`, 24 by default: when event photos are deleted at the latest.
- `CAMPUS_TEMPLATES`, `./campus-templates` by default: a folder of campus files that the host page offers as drafts. Git ignores it.
- Rules saved by 1.5.0 keep their values. New rules start with their defaults: a 30-second walking buffer, room for 16 people per station, catch-ups
  on, shooting off as before.

**Known limits**

- Not tried on real phones or on a campus. See the [rehearsal checklist](REHEARSAL_CHECKLIST.md).
- How hard the puzzles are for people, and how long walks take, are assumptions until a rehearsal.
- A web page cannot share a position or show an alarm while the phone is locked.

## 1.5.0, 23 December 2026

Numbered QR codes, a map of people only, ten kinds of harder challenges, five per station with a cooldown, up to 40 squads.
