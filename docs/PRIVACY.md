# Privacy notes

What the game stores, who sees it, and when it goes. Written for the organiser. It is not legal advice: have your company check it, above all before
you make location a condition of playing.

| What | Who sees it | How long |
| --- | --- | --- |
| Nickname, squad, role | Everyone in the match | With the match: 30 days, or `RETENTION_DAYS` |
| Latest position of a phone | Their squad and the Game Master exactly. Rivals see it rounded to 10 metres (**Rules**) | Two minutes at most without a new one. Deleted at once when the player turns it off, and for everybody when the match ends |
| Earlier positions | Nobody. They are never kept | Not stored |
| Last QR code scanned, with its age | Everyone in the match, as a number | While the check-in counts, five minutes by default. The match log keeps scans for the retention period |
| Health, points, challenges, answers given | Own squad and the Game Master. Scores are public | With the match |
| Squad selfie, optional | Own squad and the Game Master | With the match. Any squad member can remove it sooner |
| Photos for surprise events | The squad that sent it and the Game Master | One day at most (`PHOTO_HOURS`), or until the next match, or when you press **Delete all event photos now** |
| Camera pictures while scanning, aiming or checking the phone | Nobody. They stay on the phone and are not recorded | Not stored |
| Which phone got ready, camera and location status, last sign of life | The Game Master | With the match state |
| Host actions, with reasons | The Game Master | With the audit log |
| Internet addresses | Only of failed Game Master sign-ins, scrambled, to slow down guessing. Your hosting company keeps logs of its own | One day. Hosting logs: see the provider |

## What the game never does

- It has no accounts, and asks for no real names, email addresses, phone numbers or employee numbers.
- It sends nothing to analytics, advertising or AI services. Fonts and code come from the same server.
- It does not recognise faces or people, and does not record video.
- It does not treat switching apps or losing the connection as cheating.
- History and CSV files contain no positions, photos, passwords or station codes. A test checks the server’s answers for this.

## Choices players have

- **Location** is asked for once, after a screen that says who sees it and for how long. A player who says no can play with QR codes only if you allow
  it, which you do with one button. An override at the start never turns on anyone’s location.
- **Withdrawal** works at once while the phone is online. A phone without a connection cannot tell the server, so its last position disappears by itself
  after two minutes. A position that was sent before the withdrawal and arrives late is refused.
- **Photos** need a tick for consent and can be retaken. The word on the prop card works instead of a photo.
- **Being a target**, if shooting is on, can be refused in the equipment check.

## Photos on the server

The phone shrinks a picture to 1200 × 900. The server takes only JPEG, PNG or WebP up to 600 KB, checks that it is really a picture, and makes a new
JPEG from it, which removes the place, time and phone model that cameras write into files. Match updates carry only the number of an entry, never
the picture.

## What you have to do

- Tell people beforehand what is stored. The table above can be copied.
- Do not photograph real number plates, badges, screens or strangers. Use props.
- Keep campus files, floor plans, printed inventories, answer sheets and database backups private. They are never in the public repository.
- To delete everything about a match, use **History**, **Delete**. To delete a player before that, remove them under **Squads** and delete the match.
