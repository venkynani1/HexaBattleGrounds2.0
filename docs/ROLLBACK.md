# Going back to an earlier version

Never do this while a match is running, unless the match cannot go on otherwise.

## Go back from 2.0 to 1.5.0

The database can stay. Version 2.0 only adds columns and tables, and 1.5.0 ignores them. This was tried on 26 December 2026: 1.5.0 opened a database
that 2.0 had used, with a match in progress, the same station codes and the same squads, and could pause and end it. Going forward to 2.0 again
worked too.

1. Back up first. Built-in database: stop the server and copy the `data` folder. PostgreSQL: `pg_dump --schema=shadows`. On Neon you can also make
   a branch or use its history, which reaches back 6 hours on the free plan.
2. **Switch off unapproved stations.** 1.5.0 does not know “approved for play”. A station that is switched on but not approved would open. The
   Siruseri draft is safe, because all its stations are switched off.
3. Put the old version back:
   - **Vercel:** open the project, **Deployments**, choose the 1.5.0 one, **Instant Rollback**. Nothing is rebuilt. The free plan
     [only goes back to the deployment right before](https://vercel.com/docs/instant-rollback). If 2.0 was deployed more than once, deploy commit
     `8777d8b` again instead. Settings such as the host password are those of the old deployment.
   - **Laptop:** unpack `office-shadows-1.5.0.zip` into a new folder, copy `.env` and `data` into it, and start it there.
   - **From source:** `git checkout 8777d8b197109a512b1e0a089bafe7d6f0b199cf`, then `npm ci`, `npm run build`, `npm start`.
4. Open `/healthz`, sign in at `/host`, and compare the campus name and the number of stations.
5. Ask everyone to reload the page. A page of the other version may show an old map.

What you lose in 1.5.0: drafts, earlier campus versions and event photos are not shown (they stay in the database), surprise events that are running
stop, and the five fixed problems are back. Saving the campus in 1.5.0 forgets capacities, directions and approvals.

## Go back to an earlier campus

This needs no older version of the game. **Campus**, **Drafts and versions**, find it under **Earlier versions**, **Compare and go back**. The report
says which printed posters work again. The current campus is kept as a version as well. It is refused while a match runs.

## Restore a backup

Built-in database: stop the server, move the `data` folder aside, put the copy in its place, start. PostgreSQL: rename the `shadows` schema, then
load the dump. Keep the renamed one until you are sure.

## After a crash

Nothing has to be restored. Start the server again. Progress is saved before a phone hears that it counted, and phones come back by themselves. If
the server was away for more than five minutes, the match waits, paused, for **Resume match**.
