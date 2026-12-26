# Deployment

**Phones need HTTPS.** Browsers block the camera on plain `http://` addresses.

| | Vercel and Neon | Laptop and tunnel | One always-on server |
| --- | --- | --- | --- |
| Good for | The chosen home of the game | A quick test | An event where a dropped connection matters most |
| Cost | ₹0 on free plans, with the limits below | ₹0 | Usually paid |
| Address | Fixed | New each time | Fixed |
| Weak point | Every phone reconnects every few minutes, and free allowances can run out | The laptop and its network | Someone has to pay for it |

Prices and limits were checked on 26 December 2026. Check them again before an event.

**All three need the internet for phones on mobile data.** The laptop is no exception: it runs the game, but phones reach it through the tunnel. Without a
connection a phone keeps showing its last screen, says that it is offline, and counts nothing until it is back.

## What an event costs

The target is ₹100 in all. It can be met, but **it cannot be guaranteed**, for the reasons below.

| Item | Measured or assumed | Cost |
| --- | --- | --- |
| Hosting on free plans | See the allowances below | ₹0, if the plan allows an office event |
| Traffic, 100 players for one event | Measured with 100 simulated phones over a whole event: 9 MB per phone, 0.9 GB in all. With the low data preset about 8 MB and 0.8 GB | ₹0 within the allowance |
| First visit of each phone | Measured: 0.3 MB for the pages and about 0.35 MB for the QR reader. Kept by the browser afterwards | ₹0 |
| Event photos | At most 600 KB each, in the database, deleted within a day. 25 squads with two photos each are under 30 MB | ₹0 |
| Players' own mobile data | About 10 MB each, plus photos | Their plan |
| Printing, black and white A4 | 26 stations at 4 per page are 7 pages, 45 stations are 12. With the join poster, inventory and answer sheet about 15 to 20 pages. A copy shop is assumed to take ₹2 a page, so ask. [One online printer](https://printster.in/print/features/black-and-white-printout-online) lists ₹0.60 before tax and delivery | ₹30 to ₹40 |
| Tape, sleeves or lamination | Not needed for one day indoors | ₹0 to ₹60 |

What is uncertain:

- **Whether the free plan may be used.** Vercel's terms allow the Hobby plan [only for “personal or non-commercial use”](https://vercel.com/legal/terms). For a
  quiz at a company party, [a Vercel employee answered](https://community.vercel.com/t/can-i-use-hobby-for-a-quiz-app-at-a-one-time-company-party/1000000588) that it sounds fine but that they
  could not say for certain. Ask Vercel support in writing. Their Pro plan is US$20 per person and month, far over the target. Nothing in this project buys it.
- **The monthly allowances are shared** with your other Vercel apps, and rehearsals use them too.
- **Colour or large posters** cost several times more. The posters are drawn for black and white.

**To spend as little as possible:** use the rules preset **Siruseri event, low data**, print six posters per page, run the event in its own month with no other
rehearsal than the last one, close the Game Master page between sessions, and skip photo events. If Vercel says no, use the laptop and a tunnel.

## Vercel and Neon

The Vercel project is `office-shadows`. `vercel.json` holds its settings, and `api/index.js` is the server.

- **Database:** a free Neon database, connected to the project from Vercel's Storage page. This sets `DATABASE_URL`. The tables are made on first start.
- **Password:** `HOST_PASSWORD` under **Settings, Environment Variables**. Redeploy after changing it.
  Use a long one before real floor plans go in: anyone who guesses it can see them and control the match.
- **Deploying:** pushes to GitHub do not deploy, so nobody can change the game by accident during an event. Deploy on purpose from the Vercel
  dashboard, and never while a match is running.

How it copes with Vercel: servers there are short-lived, several can run at once, and
[every connection ends after five minutes](https://vercel.com/docs/functions/websockets) on the free plan. So the match lives in the database, all
servers take turns changing it, and phones are asked to reconnect every four minutes or so, before Vercel cuts them off.
[Architecture](ARCHITECTURE.md) explains it.

Limits of the free plans:

- [Vercel](https://vercel.com/docs/plans/hobby) includes 4 hours of processor time, 360 GB-hours of memory and 10 GB of traffic from the server a month.
  [Everything sent over a live connection counts as such traffic](https://vercel.com/docs/functions/websockets), so an event with 100 players takes about
  9% of it, or 8% with the low data preset. The processor took 6 to 8 minutes in the same tests, on this computer. One server uses 2 GB of memory, so that is about
  180 hours with somebody connected. **The allowance is shared by all apps in
  your Vercel account, and going over it [can pause every one of them](https://vercel.com/docs/functions/usage-and-pricing)**, so close the Game Master page when you are
  done. It also lets go by itself after 30 minutes without use, if no match is running.
- [Neon](https://neon.com/faqs/free-plan-limits-and-quotas) includes 100 compute hours, 1 GB of storage and 5 GB of traffic a month, and sleeps after
  five minutes without use. The first visit after that takes a moment longer. When Vercel runs several servers, each reads the match from the database when
  another has changed it: about 190 MB per server in the whole-event test with two servers, so 0.4 GB in all. More servers read more. If an allowance runs out, the database stops until the next
  month. No data is lost, but the match is over.
- Vercel [does not allow load tests](https://vercel.com/docs/limits/fair-use-guidelines) without permission. Do not point `npm run simulate` with many
  squads at it.
- Vercel's free plan is for personal or non-commercial use. See [what an event costs](#what-an-event-costs).

## Laptop and tunnel

1. Start the game with `start.cmd` or `./start.sh`.
2. Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)
   and run `cloudflared tunnel --url http://localhost:3000`. It prints an `https://….trycloudflare.com` address. No account is needed.
3. Stop the game. Copy `.env.example` to `.env`, then set `PUBLIC_URL` to that address, `HOST_PASSWORD`, and `TRUST_PROXY=1`. Start it again and
   leave the tunnel running.
4. Open `PUBLIC_URL/host`.

Cloudflare offers these tunnels [for testing and development](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), without an uptime promise, and with
at most 200 requests at once. Each phone holds one connection open, so 100 players fit and 160 leave little room. ngrok's free plan is no
alternative: its [1 GB of traffic a month](https://ngrok.com/docs/pricing-limits/free-plan-limits) is less than one event needs. The address changes whenever
`cloudflared` restarts, so print join posters last. Station posters and badges do not contain the address and stay valid.

Keep the laptop plugged in, and turn sleep off.

## One server elsewhere, such as Render

1. Create a free PostgreSQL database, for example on [Supabase](https://supabase.com/pricing). Copy its connection string. On Supabase use the
   **session pooler** string (port 5432), because Render cannot reach Supabase's direct IPv6 address. Add
   `?sslmode=no-verify` to the end so that the link is encrypted. (The certificate is not checked, because Supabase signs it with its own authority.)
2. In Render choose **New, Blueprint**, and pick this repository. It reads `render.yaml`.
3. Enter `HOST_PASSWORD`, `DATABASE_URL` and `PUBLIC_URL` when asked. Type secrets only there, never in chat or Git. If the final address turns out
   different, correct `PUBLIC_URL` and redeploy.
4. Open `/healthz`. It should show `"ok":true` and `"database":"postgres"`. Then sign in at `/host`.

The tables are created on first start, in a schema named `shadows`. Row-level security is on with no policies, so Supabase's public API cannot read
them.

Limits of the free plans:

- [Render](https://render.com/docs/free) sleeps after 15 minutes without traffic and takes about a minute to wake. It may also restart at any time.
  **Run one copy only**, or set `SEVERAL_SERVERS=1`. A running match is saved every two seconds and resumes, but phones will show "Reconnecting" for a while.
- The free server has 0.1 of a processor core and 512 MB of memory. 100 simulated players used about 0.08 of a core on a faster test machine, so this
  is tight and must be rehearsed.
- Free Render servers lose their files on restart. `DATABASE_URL` is therefore required there.
- Render's own free database is deleted after 30 days. Supabase pauses a free project after a week without use, so open it the day before.

If the rehearsal shows that sleeping or restarts are a problem, a paid server for the event month is the fix. That is likely to exceed the ₹100
target, so it is your decision, not a default.

## Docker

```
docker build -t office-shadows .
docker run -p 3000:3000 -v shadows:/app/data -e HOST_PASSWORD=… -e PUBLIC_URL=https://… -e TRUST_PROXY=1 office-shadows
```

## Settings

All settings are explained in [`.env.example`](../.env.example). Two deserve care:

- **`TRUST_PROXY`** is the number of proxies you control in front of the server. Too low, and all visitors share one address, so a few wrong
  passwords lock everyone out for a while. Too high, and a visitor can fake an address and keep guessing passwords.
- **`PHOTO_HOURS`** and **`RETENTION_DAYS`** decide when photos and finished matches are deleted.
- **`DATABASE_URL`** left empty uses the built-in database in `DATA_DIR`. It needs about 550 MB of memory, against about 120 MB with PostgreSQL,
  so do not use it on small servers.

## Back up

With the built-in database, stop the server and copy the `data` folder. With PostgreSQL, use `pg_dump --schema=shadows`. The backup holds the floor
plans and host records, so treat it as confidential. To go back to a backup or an older version, see [Rollback](ROLLBACK.md).

## Windows, from the ZIP or from source

Install [Node.js](https://nodejs.org) 22.12 or newer. From the ZIP: unpack it and double-click `start.cmd`. From source, in PowerShell:

```
git clone https://github.com/venkynani1/HexaBattleGrounds2.0.git
cd HexaBattleGrounds2.0
git checkout claude/project-thread-2b5a74
npm ci
npm run build
$env:HOST_PASSWORD = "a long password of your own"
npm start
```

Players use `http://localhost:3000`, the Game Master `http://localhost:3000/host`. If PowerShell refuses to run `npm`, use `npm.cmd` instead.
