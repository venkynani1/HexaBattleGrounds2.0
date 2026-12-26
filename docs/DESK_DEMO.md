# Ten-minute desk demo

One laptop, one Game Master and two squads of two. No posters, cameras or internet are needed. The browser test `tests/e2e/demo.spec.ts` plays these
same steps, so the button names here are the real ones.

## Before the guests arrive (5 minutes)

1. Start the game with `start.cmd` (Windows) or `./start.sh`. Note the host password in its window.
2. Open `http://localhost:3000/host` and sign in.
3. **Campus**, **Load the sample campus**. Skip this if you have a real campus on this computer: use another folder for the demo instead.
4. **Missions**, choose **The locked reading room**, untick **In use**, **Save missions**. The library then starts with a question that anyone can answer.
5. **Rules**, **Practice defaults**. Untick **Players must share their location**, set **QR codes to solve for the pass** to 1, **Save rules**.
6. **Print**, **6** posters per page. Write down the codes under QR 3, 5 and 9, or leave this page open in a second tab.
7. Open four **separate** windows for the players, side by side: two browsers with one normal and one private window each. Two windows of the same
   kind in one browser share a sign-in and would be the same player. Phones work too, once you have an [HTTPS address](DEPLOYMENT.md).

## The demo

| Minute | Game Master | Squads |
| --- | --- | --- |
| 0 | **Control** shows the match code. Read out the ground rules on the join page. | Night Owls: Asha starts the squad as The Boss, Kabir joins with the squad code as The Hacker. Paper Tigers: the same with Meena and Ravi. |
| 2 | **Start deployment**, **Start**. Show that each squad has a spawn of its own. Then **Go live now**, **Go live**. | See “Walk to your spawn”, then “Live” |
| 3 | Watch **Stations** and **Squads** | Both Tigers press **Scan** and type the code of **QR 3**. Ravi presses **Start challenge** on “Order number nine”. Hold the two screens together: each has clues that the other lacks. |
| 4 | On the map choose **Café noticeboard**, then **Close this station now** | The challenge ends with “You lose nothing”. No health, points or cooldown are lost. |
| 5 | | Both Owls type the code of **QR 5**. Kabir starts “Quiet question” and answers **Mars**. The squad’s pass appears. |
| 6 | **Events**, **Golden QR**, station **Garden arch**, **Start it now** | Meena types the code of **QR 9**. Her squad wins 250 points, once. |
| 7 | **Emergency stop**, **Stop now**. The top bar counts who has confirmed. Then **Resume match**. | Every screen turns red. Each player presses **I have stopped**. |
| 8 | **Control**, **Start finale now**. **Scan a pass**, type the code under the Owls’ pass. **Start the final now**. | Only the Owls get the Shadow Core. The Tigers are offered a side mission. |
| 9 | **End match**, then **History** and **Download CSV** | Memory card and draft LinkedIn post |

## If something goes differently

- “Take your time. Walk over and scan again in a few seconds”: practice rules want five seconds between two stations.
- The golden QR cannot be at the Atrium or the Plaza, because those belong to the final.
- To show a real puzzle being solved, leave Café open and allow four minutes. The puzzles are meant to be hard.
- Play again with **Control**, **New match, same squads**.

This demo uses practice rules. It shows how the game works, not how a full event feels.
