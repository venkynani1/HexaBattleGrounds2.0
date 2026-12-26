import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/shared/config.ts';
import { openDb } from '../../src/server/db/db.ts';
import type { Db } from '../../src/server/db/db.ts';
import { ROLES } from '../../src/shared/constants.ts';
import { HostClient, Phone, startServer, until } from '../server.ts';
import type { TestServer } from '../server.ts';

/*
 * Databases as version 1.5.0 (commit 8777d8b) really left them, once in the lobby and once in the middle of a match.
 * They were recorded by running that version with made-up names, badges and positions on the sample campus.
 */
interface Saved {
  code: string; savedAt: number; tokens: Record<string, string>; tables: Record<string, Record<string, unknown>[]>;
  clock?: number; scores?: Record<string, number>; hp?: number[];
}
const folder = new URL('../../src/server/db/migrations/', import.meta.url);
const read = (mode: string) => JSON.parse(gunzipSync(readFileSync(new URL(`../fixtures/match-1.5.0-${mode}.json.gz`, import.meta.url))).toString()) as { lobby: Saved; live: Saved };

async function restore(saved: Saved): Promise<Db> {
  const db = await openDb(undefined, null);
  const files = readdirSync(folder).filter((f) => f.endsWith('.sql')).sort();
  const run = async (names: string[]) => { for (const f of names) await db.query(readFileSync(new URL(f, folder), 'utf8')); };
  await db.query('CREATE SCHEMA shadows');
  await run(files.filter((f) => f < '007'));
  await db.query('SET session_replication_role = replica', []);
  for (const [table, rows] of Object.entries(saved.tables)) {
    if (rows.length === 0) continue;
    await db.query(`DELETE FROM shadows.${table}`, []);
    await db.query(`INSERT INTO shadows.${table} OVERRIDING SYSTEM VALUE SELECT * FROM jsonb_populate_recordset(NULL::shadows.${table}, $1::jsonb)`, [JSON.stringify(rows)]);
  }
  await db.query('SET session_replication_role = origin', []);
  await db.query("SELECT setval(pg_get_serial_sequence('shadows.match_events', 'seq'), (SELECT max(seq) FROM shadows.match_events))", []);
  await run(files.filter((f) => f >= '007'));
  return db;
}

describe.each([['one-server', false], ['shared', true]] as const)('a match saved by 1.5.0, %s', (mode, shared) => {
  let server: TestServer | undefined;
  let phones: Phone[] = [];
  let later = 0;
  afterEach(async () => { for (const p of phones) p.socket.close(); phones = []; await server?.stop(); server = undefined; });
  const open = async (saved: Saved) => {
    const start = Date.now();
    later = 0;
    // Ten seconds after 1.5.0 was stopped.
    server = await startServer(await restore(saved), () => saved.savedAt + 10_000 + later + Date.now() - start, { shared });
    return { host: await new HostClient(server.url).login(), url: server.url, service: server.service };
  };
  const phone = async (url: string, token: string) => { const p = await new Phone(url, token).ready(); phones.push(p); return p; };

  it('keeps the lobby, the campus and the codes on printed posters', async () => {
    const saved = read(mode).lobby;
    const { host, url, service } = await open(saved);
    expect(service.engine.state).toMatchObject({ code: saved.code, status: 'lobby' });
    // The rules that the Game Master had saved stay. Only settings that did not exist get a value.
    expect(service.engine.state.config).toMatchObject({ passQrs: 2, shooter: true, helpUp: expect.anything() });
    const { body } = await host.call<{ campus: { checkpoints: { id: string; enabled: boolean }[]; missions: unknown[] }; codes: Record<string, string> }>('GET', '/api/host/campus');
    expect(body.campus.checkpoints).toHaveLength(10);
    expect(body.campus.missions).toHaveLength(12);
    expect(body.codes).toEqual(Object.fromEntries(saved.tables.checkpoint_codes!.map((r) => [r.checkpoint_id, r.code])));
    const boss = await phone(url, saved.tokens['Night Owls gunner']!);
    expect(boss.view.squad.name).toBe('Night Owls');
    // A new version means that a phone has to be checked once more before a full match.
    expect((await host.command({ type: 'start' })).status).toBe(409);
    expect((await host.command({ type: 'start', override: 'Upgraded during the lobby' })).status).toBe(200);
  });

  it('carries a running match on, with its score, clock, challenges and players', async () => {
    const saved = read(mode).live;
    const { host, url, service } = await open(saved);
    const { state } = service.engine;
    expect(state.status).toBe('live');
    expect(Object.fromEntries(Object.values(state.squads).map((q) => [q.name, q.score]))).toEqual(saved.scores);
    expect(Object.values(state.players).map((p) => p.hp).sort()).toEqual([...saved.hp!].sort());
    expect(Math.abs(service.engine.clock - saved.clock!)).toBeLessThan(15_000);
    const owls = await Promise.all(ROLES.map((r) => phone(url, saved.tokens[`Night Owls ${r}`]!)));
    const tigers = await Promise.all((['gunner', 'scout'] as const).map((r) => phone(url, saved.tokens[`Paper Tigers ${r}`]!)));
    // Solved before the upgrade, and still counted once.
    expect(owls[0]!.view.progress!.done).toBe(1);
    // Started before the upgrade, and still running with the same deadline.
    const running = tigers[0]!.view.missions.find((m) => m.id === 'm-cafe-sums')!;
    expect(running.status).toBe('active');
    expect(running.board?.kind).toBe('cages');
    if (owls[0]!.view.clock.paused) expect((await host.command({ type: 'resume' })).status).toBe(200);
    // Long enough to walk to another station.
    const from = service.engine.clock;
    const walk = setInterval(() => { later += 2_000; }, 100);
    await until(() => service.engine.clock > from + 40_000, 15_000);
    clearInterval(walk);
    const codes = (await host.call<{ codes: Record<string, string> }>('GET', '/api/host/campus')).body.codes;
    for (const p of owls) { await p.send({ type: 'locate', on: true }); expect(await p.send({ type: 'scan', code: `OSC1:${codes['s-cafe']}` })).toMatchObject({ ok: true }); }
    expect(await owls[1]!.send({ type: 'mission.start', missionId: 'm-cafe-sums' })).toMatchObject({ ok: true });
    // The new parts work in the old match too.
    expect((await host.command({ type: 'event.plan', kind: 'transmission', startsInSec: 0, lengthSec: 120 })).status).toBe(200);
    await until(() => owls[0]!.view.specials.length === 1);
    expect((await host.command({ type: 'emergency', message: 'Test stop' })).status).toBe(200);
    await until(() => owls.every((p) => p.view.clock.emergency));
    expect((await host.command({ type: 'end' })).status).toBe(200);
    const history = (await host.call<{ campusName: string }[]>('GET', '/api/host/history')).body;
    expect(history.length).toBe(1);
  });
});

it('gives every setting that 1.5.0 did not know a default', () => {
  const old = read('one-server').lobby.tables.matches![0]!.state as { config: Record<string, unknown> };
  const added = Object.keys(defaultConfig()).filter((k) => !(k in old.config));
  expect(added.length).toBeGreaterThan(5);
});
