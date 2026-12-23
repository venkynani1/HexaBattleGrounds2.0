# Deployment

**Phones need HTTPS.** Browsers block the camera on plain `http://` addresses.

| | Vercel and Neon | Laptop and tunnel | One always-on server |
| --- | --- | --- | --- |
| Good for | The chosen home of the game | A quick test | An event where a dropped connection matters most |
| Cost | ₹0 on free plans, with the limits below | ₹0 | Usually paid |
| Address | Fixed | New each time | Fixed |
| Weak point | Every phone reconnects every few minutes, and free allowances can run out | The laptop and its network | Someone has to pay for it |

Prices and limits were checked on 22 December 2026. Check them again before an event.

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

- [Vercel](https://vercel.com/docs/plans/hobby) includes 4 hours of processor time, 360 GB-hours of memory and 10 GB of server traffic a month. One
  server uses 2 GB, so that is about 180 hours with somebody connected. **The allowance is shared by all apps in
  your Vercel account, and going over it [can pause every one of them](https://vercel.com/docs/functions/usage-and-pricing)**, so close the Game Master page when you are
  done. It also lets go by itself after 30 minutes without use, if no match is running.
- [Neon](https://neon.com/faqs/free-plan-limits-and-quotas) includes 100 compute hours, 1 GB of storage and 5 GB of traffic a month, and sleeps after
  five minutes without use. The first visit after that takes a moment longer.
- Vercel [does not allow load tests](https://vercel.com/docs/limits/fair-use-guidelines) without permission. Do not point `npm run simulate` with many
  squads at it.
- Vercel's free plan is meant for personal, non-commercial projects. Ask Vercel whether an office event is allowed before relying on it.

## Laptop and tunnel

1. Start the game with `start.cmd` or `./start.sh`.
2. Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)
   and run `cloudflared tunnel --url http://localhost:3000`. It prints an `https://….trycloudflare.com` address. No account is needed.
3. Stop the game. Copy `.env.example` to `.env`, then set `PUBLIC_URL` to that address, `HOST_PASSWORD`, and `TRUST_PROXY=1`. Start it again and
   leave the tunnel running.
4. Open `PUBLIC_URL/host`.

Cloudflare offers these tunnels for testing only, without an uptime promise, and with at most 200 requests at once. The address changes whenever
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
- **`DATABASE_URL`** left empty uses the built-in database in `DATA_DIR`. It needs about 550 MB of memory, against about 120 MB with PostgreSQL,
  so do not use it on small servers.

## Back up

With the built-in database, stop the server and copy the `data` folder. With PostgreSQL, use `pg_dump --schema=shadows`. The backup holds the floor
plans and host records, so treat it as confidential.
