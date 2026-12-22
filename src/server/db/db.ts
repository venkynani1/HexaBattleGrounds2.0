import { mkdirSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  readonly kind: 'postgres' | 'embedded';
  transaction<T>(run: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * With DATABASE_URL set, uses that PostgreSQL server. Without it, runs PostgreSQL inside this process (PGlite) and
 * keeps the files in `dataDir`, so one laptop can host an event with nothing else installed.
 */
export async function openDb(url: string | undefined, dataDir: string | null): Promise<Db> {
  return url ? openPostgres(url) : openEmbedded(dataDir);
}

function openPostgres(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 10_000 });
  // An idle connection dropping is routine on hosted databases. The next query opens a new one.
  pool.on('error', (error) => console.error('Database connection lost:', error.message));
  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    query: async <T>(sql: string, params?: unknown[]) => (await c.query(sql, params)).rows as T[],
  });
  return {
    kind: 'postgres',
    ...wrap(pool),
    async transaction(run) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await run(wrap(client));
        await client.query('COMMIT');
        return out;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function openEmbedded(dataDir: string | null): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dataDir) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const lite = await PGlite.create(dataDir ? join(dataDir, 'pgdata') : undefined);
  const wrap = (c: Pick<typeof lite, 'query' | 'exec'>): Queryable => ({
    // Without parameters, use the simple protocol, which is the one that accepts several statements at once.
    query: async <T>(sql: string, params?: unknown[]) =>
      (params ? (await c.query(sql, params)).rows : ((await c.exec(sql)).at(-1)?.rows ?? [])) as T[],
  });
  return {
    kind: 'embedded',
    ...wrap(lite),
    transaction: (run) => lite.transaction((tx) => run(wrap(tx))),
    close: () => lite.close(),
  };
}

export async function migrate(db: Db, directory: string): Promise<string[]> {
  await db.query('CREATE SCHEMA IF NOT EXISTS shadows');
  await db.query('CREATE TABLE IF NOT EXISTS shadows.migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const files = (await readdir(directory)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const name of files) {
    const sql = await readFile(join(directory, name), 'utf8');
    await db.transaction(async (q) => {
      // Two servers starting together must not both run the same file.
      await q.query('LOCK TABLE shadows.migrations IN EXCLUSIVE MODE');
      if ((await q.query('SELECT 1 FROM shadows.migrations WHERE name = $1', [name])).length) return;
      await q.query(sql);
      await q.query('INSERT INTO shadows.migrations (name) VALUES ($1)', [name]);
      applied.push(name);
    });
  }
  return applied;
}
