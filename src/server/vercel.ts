import type { Server } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { migrate, openDb } from './db/db.ts';
import { Repo } from './db/repo.ts';
import { readEnv } from './env.ts';
import { SharedMatchService } from './shared-match-service.ts';

/*
 * The server as a Vercel Function. Vercel serves the pages itself and sends everything else here. It may run several
 * copies, stop them at any time, and end every connection after five minutes. SharedMatchService is built for that.
 */
const { DATABASE_URL, HOST_PASSWORD, PUBLIC_URL, VERCEL_PROJECT_PRODUCTION_URL: domain } = process.env;
if (!DATABASE_URL) throw new Error('Connect a PostgreSQL database to this project, so that DATABASE_URL is set');
if (!HOST_PASSWORD) throw new Error('Set HOST_PASSWORD in the project’s environment variables');

const env = readEnv({ ...process.env, PUBLIC_URL: PUBLIC_URL || (domain && `https://${domain}`), TRUST_PROXY: '1', CONNECTION_SECONDS: '270' });
const db = await openDb(env.databaseUrl, null);
await migrate(db, join(dirname(fileURLToPath(import.meta.url)), 'db', 'migrations'));
const repo = new Repo(db);
await repo.purge(env.retentionDays);
await repo.purgeEventPhotos(env.photoHours, null);
const service = new SharedMatchService(repo);
await service.start();
const app = await buildApp(service, env, '');
await app.ready();

export default app.server as Server;
