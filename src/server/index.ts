import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { migrate, openDb } from './db/db.ts';
import { Repo } from './db/repo.ts';
import { readEnv } from './env.ts';
import { MatchService } from './match-service.ts';
import { SharedMatchService } from './shared-match-service.ts';

if (existsSync('.env')) process.loadEnvFile('.env');

const here = dirname(fileURLToPath(import.meta.url));
const env = readEnv(process.env);
const db = await openDb(env.databaseUrl, env.dataDir);
await migrate(db, join(here, 'db', 'migrations'));
const repo = new Repo(db);
await repo.purge(env.retentionDays);
await repo.purgeEventPhotos(env.photoHours, null);

const service = env.severalServers ? new SharedMatchService(repo) : new MatchService(repo);
await service.start();
// From source the pages are in <root>/dist/web, and from a build they are beside this file's folder.
const webRoot = [join(here, '..', 'web'), join(here, '..', '..', 'dist', 'web')].find((p) => existsSync(join(p, 'index.html'))) ?? '';
const app = await buildApp(service, env, webRoot);
await app.listen({ port: env.port, host: env.host });

const address = app.server.address();
const port = typeof address === 'object' && address ? address.port : env.port;
const lan = Object.values(networkInterfaces()).flat().filter((n) => n?.family === 'IPv4' && !n.internal).map((n) => `http://${n!.address}:${port}`);
console.log(`
OFFICE SHADOWS is running
  Players       ${env.publicUrl ?? `http://localhost:${port}`}
  Game Master   ${env.publicUrl ?? `http://localhost:${port}`}/host
  Database      ${db.kind === 'postgres' ? 'PostgreSQL' : `embedded, in ${env.dataDir}`}${env.generatedPassword ? `\n  Host password ${env.hostPassword}  (new each start; set HOST_PASSWORD to choose one)` : ''}
${env.publicUrl ? '' : `\n  On this network: ${lan.join('  ') || 'none found'}\n  Phone cameras only work over HTTPS. See docs/DEPLOYMENT.md.\n`}`);

const hourly = setInterval(() => {
  repo.purge(env.retentionDays).then(() => repo.purgeEventPhotos(env.photoHours, null)).catch((e: unknown) => console.error('Clean-up failed:', e));
}, 3_600_000);
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(hourly);
    app.close().then(() => service.stop()).then(() => db.close()).then(() => process.exit(0), (e: unknown) => {
      console.error('Shutdown failed:', e);
      process.exit(1);
    });
  });
}
