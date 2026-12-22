# Office Shadows • Campus pilot

## Run on one laptop
Install Node.js 22 or 24. Extract the entire folder. On Windows double-click Start.cmd or open a terminal in the folder and run **node server.js**. No npm install, database, paid API or account required. Keep the terminal open. Run **node test.js** separately for the rules test.

1. Open http://localhost:3000 in a normal window. Expand Host controls and enter the PIN printed in the terminal. Keep the PIN private. Edit six station labels before printing. Station 1 must fit the finale. Print the QR sheet with the host button or use its short codes for a desk test.
2. Open the address in a private window. Create a squad as Gunner. Each player needs an independent browser profile or phone. Tabs sharing a profile share a character. Use the squad invite for the other roles.
3. Host → Start → Practice allows incomplete teams and reveals missing clues. After five seconds check in by typing the first station code. Open the team vault, combine the digits, try the signal challenge and watch the host standings. Practice lasts five minutes. End then New match clears all players but keeps your station codes. Refresh old player screens to rejoin.
4. For a combat trial use a second independent squad. Both players check in at the same open station. Opponent taps Show target badge and holds the phone still. Gunner taps Aim, centres the QR and presses Fire. Repeat for each shot. Camera frames stay on the device. This uses badge recognition, not human tracking. A photographed badge or copied station code can be reused. This is an honour-system pilot for trusted groups.

## Campus match
Run **one** Node server with a writable persistent working directory behind an approved HTTPS address reachable over mobile data. Route both / and /game to that process, including POST requests. Set PORT if your host requires it. HOST_PIN optionally sets a private admin code instead of the random startup PIN. Never expose the working directory as static hosting. Localhost works on the host computer only. Static Pages alone cannot run this server. No public endpoint or hosting is included. Check hosting and printing costs against ₹100 before committing. A lost connection needs a reconnect to the same server using the same browser. The timer keeps going. Protect match.private and its temporary copy, which contain player tokens and codes. Do not publish them. Stop the process before removing saved state. Keep the server clock correct.

Use nicknames. Brief everyone, walk routes beforehand and set 5 or 7 minutes for deployment. Use only approved, level, stationary play zones away from workstations, stairs, exits and traffic. No running or physical contact. Never film bystanders. Stop play immediately on a safety issue. Host can pause or end. Test camera permissions, mobile coverage and actual group size on site before launch.

- Four unique roles per squad. Up to 25 squads. Full games last 60, 75 or 90 minutes. Spawn stations rotate across squads with a randomized starting offset. Multiple squads can share a station. Each assigned arrival earns 10 points once.
- Scan again every five minutes. Presence is by check-in only. Station list is schematic. Stations 5–6 close at 55%, only station 1 remains at 80%. No damage for walking slowly.
- Combine four digits in role order. Anyone can submit. Each station vault pays 100 once, 150 while starred, restores ammo and heals 20 for conscious players. Signal puzzles rotate every tenth of the match and award 60 once per squad per interval before the finale. Decoder coordinates answers. Scout sees active enemy check-ins.
- Gunner has eight rounds, two seconds between hits, four seconds to reload. A hit takes 25 HP. Knockout awards 20. Medic can restore 50 HP in the same zone every 45 seconds. Everyone returns at 50 HP after 45 seconds even on a squad wipe.
- Shadow Core replaces normal vaults for the last fifth. Solve once for 300. Highest total wins, ties share victory. The host can end early.
- Refresh interval 1.5 seconds. Controlled pilot only. No identity verification, anti-cheat guarantee, distributed persistence, native spatial AR, GPS, BLE, background alerts or network load certification. Run a rehearsal first.

## Credits
QR generator from qrcode-terminal (Kazuhiko Arase, MIT, source headers and QRCode/LICENSE). Bundled jsQR 1.4.0 under Apache 2.0, see jsQR.LICENSE. No third-party game assets.
