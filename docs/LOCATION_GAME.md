# The live location game

On by default. Switch it off under **Rules, How it plays** for the classic rules, with stations on the map and no rivals.

## How a match goes

1. **Lobby.** Every player turns on location before they can get ready, after reading who sees it and for how long. You can let anyone play with QR codes
   only, with one button.
2. **Spawn.** Each squad gets a spawn station with room for all of it, spread as evenly as the places allow. If they cannot hold everyone at once,
   squads walk in groups, each with the full time. That is a squad's first circle, and it scans there.
3. **Search.** The map shows people and the safe circle, and nothing else: no buildings, no floors, no QR codes. The Stalker's pulse gives a clue to
   the nearest code.
4. **Solve.** A QR code gives each squad its challenges one at a time, easiest first, with a cooldown after each one (three minutes, under **Rules**).
   The cooldown belongs to that squad and that code, so the squad can wait or go and find another. Other squads are not held up.
5. **Pass.** One solved challenge makes a QR code count. Seven different codes earn the pass. The rest are extra points.
   **A fair way back:** when so many codes have closed that a squad can no longer reach seven, it may solve catch-up challenges at any open station,
   exactly as many as it is missing. They need three people, score no points and have the same cooldown. The pass then shows “with catch-ups”.
6. **The zone shrinks.** Closures are announced five minutes ahead, with the numbers of the QR codes that will close. A player outside has one minute, then loses 5 HP every 30 seconds until they scan in
   an open zone, or their phone shows them back inside outdoors. A challenge only starts if its whole time still fits before the station closes. If you
   close a station by hand, whatever runs there ends without any loss, and hints are paid back.
7. **Final.** When only the Core is open, squads bring their pass. You scan it under **Control**. The final challenge starts at the same moment for
   every squad you let in: when you press the button, or by itself after three minutes. Earned passes that are not scanned yet hold it back once.
   If nobody earned a pass, you can give one, with a reason. Squads without a pass may play one side mission for a few points. Large events can use
   several check-in points at the Core. The game tells each squad which one is theirs.

All these numbers are under **Rules**.

## Where positions come from

| Phone | What everyone sees |
| --- | --- |
| Gives a position good to 75 metres | That spot. Outdoors it is usually right to within 5 to 20 metres, indoors often only to 30 to 60. |
| Gives none, but has scanned a QR code whose place is known | A spot beside that QR code |
| Gives none, and the QR code's place is not known yet | No marker. The map lists the player as “at QR 12”. |

A marker shows how old its position is, and is deleted after two minutes without a new one. Rivals see positions rounded to ten metres. A player who
turns location off disappears from every phone within seconds, and a late position from before that is refused. A scan is shown as “at QR 12”, never as
a live position. **Phones only share while the game is open on the screen.** That is a limit of web
pages, and the game keeps the screen awake for it.

**Set the middle of the circle before the match.** Stand at the Shadow Core with your phone, open its station under **Campus** and press
**Use where I am standing**. Until then players see each other but no circle. Doing the same at the other stations makes the circle exact. The game also
learns a station's place during a match, from every scan by a phone with a good position. While some places are unknown, the circle is an estimate that
starts at 300 metres, and only the closed QR codes decide who loses health, never the drawn edge.

The Game Master's own map does show floors and zones. Two located stations on an outdoor floor put live positions on it.

## Setting up the QR codes

Each station has a **QR number**, printed large on its poster, and a **clue for The Stalker**. Several squads can solve the same code, each with a puzzle of its own. Hang more codes than the pass needs, and keep enough of
them in zones that close late. Tell squads the places are hidden, not locked away: every code must be reachable without entering a closed area.

## Privacy

- Ask your company before you make location a condition of playing.
- The full table of what is stored is in the [privacy notes](PRIVACY.md).
- The server keeps one reference point and each player's latest distance from it, and wipes both when the match ends. No track is kept. The match record does keep which QR codes were scanned.
- The server cannot prove that a phone tells the truth about its location. Scans stay the main proof.
