import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { practiceConfig } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import type { FireResult } from '../../src/shared/protocol.ts';
import { sampleCampus } from '../../src/shared/sample-campus.ts';
import type { Db } from '../../src/server/db/db.ts';
import { freshDb, HostClient, joinMatch, Phone, startServer, until } from '../server.ts';
import type { TestServer } from '../server.ts';

/* Several servers on one database, as Vercel may run them. Half the players are on each. */

let db: Db;
let a: TestServer;
let b: TestServer;
let host: HostClient;
let ahead = 0;
const now = () => Date.now() + ahead;
const phones: Record<string, Phone> = {};
const tokens: Record<string, string> = {};
const shared = { shared: true };

beforeAll(async () => {
  db = await freshDb();
  // Both start at the same moment on an empty database.
  [a, b] = await Promise.all([startServer(db, now, shared), startServer(db, now, shared)]);
  host = await new HostClient(a.url).login();
  await host.call('PUT', '/api/host/campus', { campus: sampleCampus(), revision: 0 });
  await host.command({ type: 'config', config: { ...practiceConfig(), hunt: false, shooter: true, minTravelSec: 0, eventEverySec: 1800 } });
});
afterAll(async () => {
  for (const p of Object.values(phones)) p.socket.disconnect();
  await Promise.all([a.stop(), b.stop()]);
  await db.close();
});
const code = (id: string) => a.service.engine.content.stationCodes[id]!;

describe('two servers, one match', () => {
  it('opens a single match', async () => {
    expect(await db.query('SELECT id FROM shadows.matches', [])).toHaveLength(1);
    expect(a.service.engine.state.id).toBe(b.service.engine.state.id);
  });

  it('forms one squad from people on different servers', async () => {
    const matchCode = a.service.engine.state.code;
    for (const squad of ['Alpha', 'Bravo']) {
      let invite = '';
      for (const [i, role] of ROLES.entries()) {
        const server = i % 2 ? b : a;
        const r = await joinMatch(server.url, { matchCode, name: `${squad} ${role}`, role, squad: invite ? { mode: 'join', code: invite } : { mode: 'create', name: squad } });
        expect(r.status).toBe(200);
        const key = `${squad}-${role}`;
        tokens[key] = r.body.token;
        phones[key] = await new Phone(server.url, r.body.token).ready();
        invite ||= phones[key].view.squad.code;
      }
    }
    await until(() => Object.values(phones).every((p) => p.view.squad.members.length === 4 && p.view.squad.members.every((m) => m.online)));
  });

  it('gives a seat to one person only, when two ask different servers for it at once', async () => {
    const matchCode = a.service.engine.state.code;
    const make = await joinMatch(a.url, { matchCode, name: 'Solo', role: 'medic', squad: { mode: 'create', name: 'Charlie' } });
    const solo = await new Phone(a.url, make.body.token).ready();
    const ask = (url: string, name: string) => joinMatch(url, { matchCode, name, role: 'scout', squad: { mode: 'join', code: solo.view.squad.code } });
    const got = await Promise.all([ask(a.url, 'First'), ask(b.url, 'Second'), ask(a.url, 'Third'), ask(b.url, 'Fourth')]);
    expect(got.filter((r) => r.status === 200)).toHaveLength(1);
    solo.socket.disconnect();
    await a.service.fresh();
    for (const p of Object.values(a.service.engine.state.players)) if (['Solo', 'First', 'Second', 'Third', 'Fourth'].includes(p.name)) await host.command({ type: 'kick', playerId: p.id });
  });

  it('starts for everyone, and passes hits and news between servers', async () => {
    expect(await host.command({ type: 'start' })).toMatchObject({ status: 200 });
    await host.command({ type: 'skipDeployment' });
    await until(() => Object.values(phones).every((p) => p.view.match.status === 'live'));
    const gunner = phones['Alpha-gunner']!;
    const target = Object.entries(phones).find(([key, p]) => key.startsWith('Bravo') && p.url !== gunner.url)![1];
    for (const p of [gunner, target]) expect(await p.send({ type: 'scan', code: code('s-cafe') })).toMatchObject({ ok: true });
    const badge = await target.send<{ token: string }>({ type: 'badge' });
    if (!badge.ok) throw new Error(badge.message);
    expect(await gunner.send<FireResult>({ type: 'fire', badge: badge.data.token }, 'shot-heard-twice')).toMatchObject({ ok: true, data: { hit: true, targetHp: 75 } });
    await until(() => target.view.me.hp === 75);
    await until(() => target.notices.some((t) => t.startsWith('Hit by')));
    expect(new Set(target.notices).size).toBe(target.notices.length);
  });

  it('answers a repeated command from memory, even on the other server', async () => {
    const other = await new Phone(phones['Alpha-gunner']!.url === a.url ? b.url : a.url, tokens['Alpha-gunner']!).ready();
    await until(() => phones['Alpha-gunner']!.closed === 'replaced');
    phones['Alpha-gunner'] = other;
    expect(await other.send<FireResult>({ type: 'fire', badge: 'anything' }, 'shot-heard-twice')).toMatchObject({ ok: true, data: { hit: true, targetHp: 75 } });
    expect(other.view.me.ammo).toBe(7);
  });

  it('stops every phone on every server', async () => {
    expect((await (await new HostClient(b.url).login()).command({ type: 'emergency', message: 'Stop' })).status).toBe(200);
    await until(() => Object.values(phones).every((p) => p.view.clock.emergency));
    await host.command({ type: 'resume' });
    await until(() => Object.values(phones).every((p) => !p.view.clock.emergency));
  });

  it('moves the match on once per second, not once per server', async () => {
    const saves = () => a.service.metrics.saves + b.service.metrics.saves;
    const before = saves();
    await new Promise((r) => { setTimeout(r, 3_000); });
    expect(saves() - before).toBeGreaterThanOrEqual(2);
    expect(saves() - before).toBeLessThanOrEqual(6);
  });

  it('takes players offline when their server vanishes, and lets them carry on elsewhere', async () => {
    const lost = Object.entries(phones).filter(([, p]) => p.url === b.url);
    expect(lost.length).toBeGreaterThan(0);
    // A server that is killed never says goodbye.
    const dead = b.service as unknown as { apply: unknown; poll: NodeJS.Timeout };
    clearInterval(dead.poll);
    dead.apply = () => new Promise(() => undefined);
    for (const [, p] of lost) p.socket.disconnect();
    const watcher = Object.values(phones).find((p) => p.url === a.url)!;
    for (let i = 0; i < 5; i++) { ahead += 5_000; await a.service.fresh(); await new Promise((r) => { setTimeout(r, 500); }); }
    await until(() => watcher.view.squad.members.some((m) => !m.online));
    for (const [key] of lost) phones[key] = await new Phone(a.url, tokens[key]!).ready();
    await until(() => watcher.view.squad.members.every((m) => m.online));
    expect(phones['Alpha-gunner']!.view.me.ammo).toBe(7);
    b = await startServer(db, now, shared);
  });

  it('keeps nothing from a save that failed', async () => {
    const real = db.transaction;
    const gunner = phones['Alpha-gunner']!;
    let fail = 1;
    // The work is done and then lost, as when the connection breaks before the commit.
    Object.assign(db, { transaction: (run: Parameters<Db['transaction']>[0]) => real.call(db, async (q) => { const out = await run(q); if (fail-- > 0) throw new Error('connection lost'); return out; }) });
    try {
      const unanswered = gunner.socket.timeout(700).emitWithAck('command', { cid: 'lost-reload-1', command: { type: 'reload' } });
      await expect(unanswered).rejects.toThrow();
      expect(await gunner.send({ type: 'reload' }, 'lost-reload-1')).toMatchObject({ ok: true });
    } finally {
      Object.assign(db, { transaction: real });
    }
  });

  it('carries squads into the next match on both servers', async () => {
    const onB = await new Phone(b.url, tokens['Bravo-medic']!).ready();
    phones['Bravo-medic'] = onB;
    await host.command({ type: 'end' });
    await until(() => onB.view.match.status === 'ended');
    const before = onB.view.match.id;
    expect((await host.call('POST', '/api/host/match', { keepSquads: true })).status).toBe(200);
    await until(() => Object.values(phones).every((p) => p.closed === '' && p.view.match.status === 'lobby' && p.view.match.id !== before));
    expect((await host.call<unknown[]>('GET', '/api/host/history')).body).toHaveLength(1);
    expect((await host.call('POST', '/api/host/match', { keepSquads: false })).status).toBe(200);
    await until(() => Object.values(phones).every((p) => p.closed === 'new_match'));
  });
});

it('has phones reconnect before their time runs out, without going offline', async () => {
  const s = await startServer(db, undefined, { shared: true, rotateMs: 1_000 });
  const { body } = await joinMatch(s.url, { matchCode: s.service.engine.state.code, name: 'Rota', role: 'medic', squad: { mode: 'create', name: 'Delta' } });
  const p = await new Phone(s.url, body.token).ready();
  await until(() => p.rotations >= 2 && p.socket.connected);
  await new Promise((r) => { setTimeout(r, 300); });
  expect(p.closed).toBe('');
  await s.service.fresh();
  expect(s.service.engine.state.players[body.playerId]!.online).toBe(true);
  p.socket.disconnect();
  await s.stop();
});
