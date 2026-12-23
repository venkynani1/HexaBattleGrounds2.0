# The live location game

On by default. Switch it off under **Rules, How it plays** for the classic rules, with stations on the map and no rivals.

## How a match goes

1. **Lobby.** Every player turns on location before they can get ready. You can excuse someone under **Squads**.
2. **Spawn.** Each squad gets its own spawn station, as far as there are enough. That is its first circle, and it scans there.
3. **Search.** The map shows zones and every rival, but no QR codes until the squad finds them. The Stalker's pulse gives a clue to the nearest one.
4. **Pass.** One finished mission makes a QR code count as solved. Seven solved codes earn the pass.
5. **The zone shrinks.** Closures are announced five minutes ahead. A player outside has one minute, then loses 5 HP every 30 seconds until they scan in
   an open zone, or their phone shows them back inside outdoors.
6. **Final.** When only the Core is open, squads bring their pass. You scan it under **Control**. The final challenge starts at the same moment for
   every squad you let in: when you press the button, or by itself after three minutes. Earned passes that are not scanned yet hold it back once.
   If nobody earned a pass, you can give one.

All these numbers are under **Rules**.

## Where positions come from

| Where | Source | What rivals see |
| --- | --- | --- |
| Outdoors | The phone's own location, about every 8 seconds while the player moves | The spot, usually right to within 5 to 20 metres |
| Indoors | The last QR scan. Phones cannot tell floors or rooms apart. | The zone of that scan, never the spot where the QR code hangs |

A marker shows how old its position is and fades after two minutes. **Phones only share while the game is open on the screen.** That is a limit of web
pages, and the game keeps the screen awake for it.

Outdoor positions need to know how the map lies on the ground. Stand at two or more outdoor stations, at least 30 metres apart, open each under
**Campus** and press **Use where I am standing**. Clicking the empty floor shows how large the map comes out and how well the stations agree. Until
then only scans move people on that map.

## Setting up the QR codes

Each station has a **QR number**, printed large on its poster, and a **clue for The Stalker**. Several squads can solve the same code, each with a puzzle of its own. Hang more codes than the pass needs, and keep enough of
them in zones that close late. Tell squads the places are hidden, not locked away: every code must be reachable without entering a closed area.

## Privacy

- Ask your company before you make location a condition of playing.
- The server turns each position into a map position and throws the coordinates away. It keeps only the latest one per player, and wipes it when the
  match ends. The match record does keep which QR codes were scanned.
- The server cannot prove that a phone tells the truth about its location. Scans stay the main proof.
