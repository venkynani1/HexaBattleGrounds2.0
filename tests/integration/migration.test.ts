import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { MISSION_TYPES } from '../../src/shared/constants.ts';

const folder = new URL('../../src/server/db/migrations/', import.meta.url);

it('gives saved missions of the retired types a new challenge and leaves questions alone', async () => {
  const db = new PGlite();
  await db.exec('CREATE SCHEMA shadows');
  const files = readdirSync(folder).sort();
  const run = (name: string) => db.exec(readFileSync(new URL(name, folder), 'utf8'));
  for (const f of files.filter((x) => x < '005')) await run(f);
  await db.exec('ALTER TABLE shadows.missions DROP CONSTRAINT missions_checkpoint_id_fkey');
  const old = ['vault', 'cipher', 'signal', 'timed', 'roles', 'relay', 'question'];
  for (const [i, type] of old.entries()) {
    await db.query(`INSERT INTO shadows.missions VALUES ($1, 's-one', $2, $3, 'Old brief', $4, 2, 90, 1, true, '', '["Mars"]', '["s-one","s-two"]', $5)`, [`m-${type}`, type, `Title ${type}`, 100 + i, i]);
  }
  for (const f of files.filter((x) => x >= '005')) await run(f);
  const { rows } = await db.query<{ type: string; title: string; points: number; brief: string; time_limit_sec: number }>('SELECT * FROM shadows.missions ORDER BY sort');
  expect(rows.map((r) => [r.title, r.points])).toEqual(old.map((t, i) => [`Title ${t}`, 100 + i]));
  const changed = rows.slice(0, 6);
  expect(new Set(changed.map((r) => r.type)).size).toBe(6);
  for (const r of changed) {
    expect(MISSION_TYPES).toContain(r.type);
    expect(r).toMatchObject({ brief: '', time_limit_sec: 0 });
  }
  expect(rows[6]).toMatchObject({ type: 'question', brief: 'Old brief', time_limit_sec: 90 });
  await db.close();
});
