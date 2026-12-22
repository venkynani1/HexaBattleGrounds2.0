# Deployment

Two things are always true:

- **Phones need HTTPS.** Browsers block the camera on plain `http://` addresses.
- **Run exactly one copy of the server.** It holds the live match in memory. Vercel, Netlify and similar hosts cannot run it.

| | Laptop and tunnel | Render and a PostgreSQL host |
| --- | --- | --- |
| Good for | Tests and rehearsals | An event, after a rehearsal on it |
| Cost | ₹0 | ₹0 on free plans, with the limits below |
| Address | New each time | Fixed |
| Weak point | The laptop, its network, and no uptime promise | Free servers sleep and may restart |

Prices and limits were checked on 22 December 2026. Check them again before an event.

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

## Render and PostgreSQL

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
  A running match is saved every two seconds and resumes, but phones will show "Reconnecting" for a while.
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
