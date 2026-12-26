import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { io } from 'socket.io-client';
import { practiceConfig } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import type { FireResult } from '../../src/shared/protocol.ts';
import { sampleCampus } from '../../src/shared/sample-campus.ts';
import type { Db } from '../../src/server/db/db.ts';
import { freshDb, HostClient, joinMatch, PASSWORD, Phone, SHARED, startServer, until } from '../server.ts';
import type { TestServer } from '../server.ts';

let db: Db;
let server: TestServer;
let host: HostClient;
let clock = Date.now();
const phones: Phone[] = [];

beforeAll(async () => {
  db = await freshDb();
  server = await startServer(db, () => clock);
  host = await new HostClient(server.url).login();
});
afterAll(async () => {
  for (const p of phones) p.socket.disconnect();
  await server.stop();
  await db.close();
});

const phone = async (token: string) => {
  const p = await new Phone(server.url, token).ready();
  phones.push(p);
  return p;
};
const stationCode = (id: string) => server.service.engine.content.stationCodes[id]!;

describe('host access', () => {
  it('keeps every host route behind a sign-in', async () => {
    const stranger = new HostClient(server.url);
    for (const [method, path] of [['GET', '/api/host/campus'], ['GET', '/api/host/feed'], ['POST', '/api/host/command'], ['PUT', '/api/host/campus'], ['POST', '/api/host/badges']] as const) {
      expect((await stranger.call(method, path, method === 'GET' ? undefined : {})).status).toBe(401);
    }
    expect((await stranger.call('POST', '/api/host/login', { password: 'wrong password' })).status).toBe(401);
  });

  it('refuses changes that lack the same-site header, even with a valid cookie', async () => {
    const r = await fetch(`${server.url}/api/host/command`, { method: 'POST', headers: { cookie: host.cookie, 'content-type': 'application/json' }, body: '{"type":"end"}' });
    expect(r.status).toBe(403);
  });

  it('sets a cookie that scripts and other sites cannot use', async () => {
    const r = await fetch(`${server.url}/api/host/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict/);
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('refuses the host socket without a cookie, and sockets opened by other sites', async () => {
    const attempt = (path: string, headers: Record<string, string>) => new Promise<string>((done) => {
      const s = io(server.url + path, { transports: ['websocket'], extraHeaders: headers, forceNew: true, reconnection: false });
      s.on('connect', () => { s.disconnect(); done('connected'); });
      s.on('connect_error', (e) => { s.disconnect(); done(e.message); });
    });
    expect(await attempt('/host', {})).toBe('signed_out');
    expect(await attempt('/host', { cookie: host.cookie })).toBe('connected');
    expect(await attempt('/host', { cookie: host.cookie, origin: 'https://evil.example' })).not.toBe('connected');
  });
});

it('limits password guesses by real address, whatever the visitor claims', async () => {
  const { buildApp } = await import('../../src/server/app.ts');
  const { readEnv } = await import('../../src/server/env.ts');
  const app = await buildApp(server.service, readEnv({ HOST_PASSWORD: PASSWORD, TRUST_PROXY: '1' }), '');
  const guess = (n: number, real: string) => app.inject({ method: 'POST', url: '/api/host/login', headers: { 'x-forwarded-for': `10.0.0.${n}, ${real}` }, payload: { password: `guess number ${n}` } });
  const codes = [];
  for (let i = 0; i < 9; i++) codes.push((await guess(i, '203.0.113.5')).statusCode);
  expect(codes.at(-1)).toBe(429);
  expect((await guess(1, '203.0.113.6')).statusCode).toBe(401);
  await app.close();
});

describe('campus storage', () => {
  it('saves and reloads the map exactly, keeps station codes, and blocks stale edits', async () => {
    const saved = await host.call<{ revision: number; campus: unknown; codes: Record<string, string> }>('PUT', '/api/host/campus', { campus: sampleCampus(), revision: 0 });
    expect(saved.status).toBe(200);
    expect(saved.body.campus).toEqual(sampleCampus());
    const again = await host.call<{ codes: Record<string, string> }>('PUT', '/api/host/campus', { campus: sampleCampus(), revision: 1 });
    expect(again.body.codes).toEqual(saved.body.codes);
    expect((await host.call('PUT', '/api/host/campus', { campus: sampleCampus(), revision: 1 })).body).toMatchObject({ code: 'stale' });
  });

  it('stores real images only, and shows them only to people in the match', async () => {
    const put = (body: Buffer) => fetch(`${server.url}/api/host/plans/f-atlas-0`, {
      method: 'PUT', headers: { cookie: host.cookie, 'x-office-shadows': '1', 'content-type': 'image/png' }, body: new Uint8Array(body),
    });
    expect((await put(Buffer.from('<svg onload=alert(1)>'))).status).toBe(409);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
    expect((await put(png)).status).toBe(200);
    expect((await fetch(`${server.url}/api/plans/f-atlas-0`)).status).toBe(401);
    const seen = await fetch(`${server.url}/api/plans/f-atlas-0`, { headers: { cookie: host.cookie } });
    expect(Buffer.from(await seen.arrayBuffer()).equals(png)).toBe(true);
    // Saving the map again must not lose the plan.
    await host.call('PUT', '/api/host/campus', { campus: sampleCampus(), revision: 2 });
    const { body } = await host.call<{ campus: ReturnType<typeof sampleCampus> }>('GET', '/api/host/campus');
    expect(body.campus.buildings[0]!.floors[0]!.hasPlan).toBe(true);
  });
});

describe('a match over real sockets', () => {
  const tokens: Record<string, string> = {};
  const p: Record<string, Phone> = {};

  it('joins two squads and shows them to each other live', async () => {
    await host.command({ type: 'config', config: { ...practiceConfig(), hunt: false, shooter: true } });
    const matchCode = server.service.engine.state.code;
    for (const squad of ['Alpha', 'Bravo']) {
      let code = '';
      for (const role of ROLES) {
        const r = await joinMatch(server.url, { matchCode, name: `${squad} ${role}`, role, squad: code ? { mode: 'join', code } : { mode: 'create', name: squad } });
        expect(r.status).toBe(200);
        tokens[`${squad}-${role}`] = r.body.token;
        code ||= server.service.engine.squad(server.service.engine.player(r.body.playerId).squadId).code;
      }
    }
    for (const [key, token] of Object.entries(tokens)) p[key] = await phone(token);
    await p['Alpha-medic']!.send({ type: 'ready', ready: true });
    await until(() => p['Alpha-gunner']!.view.squad.members.find((m) => m.role === 'medic')!.ready);
  });

  it('refuses a made-up session', async () => {
    const s = io(server.url, { auth: { token: 'nope' }, transports: ['websocket'], forceNew: true });
    expect(await new Promise((done) => { s.on('connect_error', (e) => done(e.message)); })).toBe('signed_out');
    s.disconnect();
  });

  it('carries out a repeated command only once', async () => {
    expect((await host.command({ type: 'start' })).status).toBe(200);
    await host.command({ type: 'skipDeployment' });
    for (const key of ['Alpha-gunner', 'Bravo-medic']) expect(await p[key]!.send({ type: 'scan', code: stationCode('s-cafe') })).toMatchObject({ ok: true });
    const badge = await p['Bravo-medic']!.send<{ token: string }>({ type: 'badge' });
    if (!badge.ok) throw new Error(badge.message);
    const fire = () => p['Alpha-gunner']!.send<FireResult>({ type: 'fire', badge: badge.data.token }, 'same-command-id');
    const [first, second] = [await fire(), await fire()];
    expect(first).toMatchObject({ ok: true, data: { hit: true, targetHp: 75, ammo: 7 } });
    expect(second).toEqual(first);
    await until(() => p['Bravo-medic']!.view.me.hp === 75);
  });

  it('rejects malformed and flooding messages without falling over', async () => {
    const gunner = p['Alpha-gunner']!;
    const raw = (m: unknown) => gunner.socket.timeout(5_000).emitWithAck('command', m);
    expect(await raw({ cid: 'abcdefgh', command: { type: 'setHp', hp: 9999 } })).toMatchObject({ ok: false, code: 'invalid' });
    expect(await raw(null)).toMatchObject({ ok: false });
    const answers = await Promise.all(Array.from({ length: 60 }, () => gunner.send({ type: 'reload' })));
    expect(answers.some((a) => !a.ok && a.code === 'slow_down')).toBe(true);
  });

  it('signs the first phone out when a second one takes over', async () => {
    const second = await phone(tokens['Alpha-scout']!);
    await until(() => p['Alpha-scout']!.closed === 'replaced');
    expect(second.view.me.name).toBe('Alpha scout');
    const moved = await host.call<{ token: string }>('POST', '/api/host/relink', { playerId: second.view.me.id });
    await until(() => second.closed === 'replaced');
    p['Alpha-scout'] = await phone(moved.body.token);
    const old = io(server.url, { auth: { token: tokens['Alpha-scout'] }, transports: ['websocket'], forceNew: true });
    expect(await new Promise((done) => { old.on('connect_error', (e) => done(e.message)); })).toBe('signed_out');
    old.disconnect();
  });

  it('stops play on every phone in an emergency', async () => {
    await host.command({ type: 'emergency', message: 'Fire drill' });
    await until(() => Object.values(p).every((x) => x.view.clock.emergency));
    expect(p['Bravo-scout']!.view.clock.pauseMessage).toBe('Fire drill');
    expect(await p['Bravo-gunner']!.send({ type: 'scan', code: stationCode('s-cafe') })).toMatchObject({ ok: false, code: 'paused' });
    await host.command({ type: 'resume' });
  });

  // Servers that share a match have nowhere else to agree on a stop, so this is a strength of the single server only.
  it.skipIf(SHARED)('still stops play when the database is unreachable, and saves once it is back', async () => {
    const real = db.transaction;
    const query = db.query;
    const down = () => Promise.reject(new Error('database down'));
    Object.assign(db, { transaction: down, query: down });
    try {
      expect(await host.command({ type: 'emergency', message: 'Offline test' })).toMatchObject({ status: 200 });
      await until(() => p['Bravo-scout']!.view.clock.pauseMessage === 'Offline test');
    } finally {
      Object.assign(db, { transaction: real, query });
    }
    await host.command({ type: 'resume' });
    const feed = await host.call<{ text: string }[]>('GET', '/api/host/feed');
    expect(feed.body.some((f) => f.text.includes('Offline test'))).toBe(true);
  });

  it('survives a restart with the same sessions, health and clock', async () => {
    const before = server.service.engine.clockAt(clock);
    const medic = p['Bravo-medic']!;
    for (const x of Object.values(p)) x.socket.disconnect();
    await server.stop();
    clock += 60_000;
    server = await startServer(db, () => clock);
    host = await new HostClient(server.url).login();
    const back = await phone(tokens['Bravo-medic']!);
    expect(back.view.me.hp).toBe(medic.view.me.hp);
    expect(Math.abs(back.view.clock.now - before)).toBeLessThan(1_000);
    expect(back.view.match.status).toBe('live');
  });

  it('stays paused after a long outage until the host resumes', async () => {
    await server.stop();
    clock += 3_600_000;
    server = await startServer(db, () => clock);
    host = await new HostClient(server.url).login();
    expect(server.service.engine.paused).toBe(true);
    expect(server.service.engine.state.status).toBe('live');
    expect((await host.command({ type: 'resume' })).status).toBe(200);
  });

  it('records results and a log, then opens a new match with the same squads', async () => {
    await host.command({ type: 'end' });
    const history = await host.call<{ board: { name: string }[] }[]>('GET', '/api/host/history');
    expect(history.body[0]!.board).toHaveLength(2);
    const feed = await host.call<{ type: string }[]>('GET', '/api/host/feed');
    const types = new Set(feed.body.map((f) => f.type));
    for (const t of ['deploy', 'live', 'hit', 'emergency', 'ended']) expect(types).toContain(t);
    expect((await host.call('POST', '/api/host/match', { keepSquads: true })).status).toBe(200);
    const back = await phone(tokens['Bravo-gunner']!);
    expect(back.view.match.status).toBe('lobby');
    expect(back.view.me).toMatchObject({ hp: 100, role: 'gunner' });
    expect(back.view.squad.members).toHaveLength(4);
  });

  it('deletes old matches once the retention period has passed', async () => {
    await db.query("UPDATE shadows.matches SET ended_at = now() - interval '40 days' WHERE status = 'ended'", []);
    expect(await server.repo.purge(30)).toBe(1);
    expect(await db.query('SELECT * FROM shadows.match_events e WHERE NOT EXISTS (SELECT 1 FROM shadows.matches m WHERE m.id = e.match_id)', [])).toEqual([]);
  });
});

it('protects every table with row-level security', async () => {
  const open = await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'shadows' AND NOT rowsecurity AND tablename <> 'migrations'", []);
  expect(open).toEqual([]);
});

describe('squad photos', () => {
  let jpeg: Buffer;
  beforeAll(async () => {
    // As a camera would write it, with the place in it.
    jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#345678' } }).withExif({ IFD0: { Make: 'Secret Phone' }, IFD3: { GPSLatitude: '12/1 49/1 0/1' } }).jpeg().toBuffer();
  });
  it('belong to one squad: only The Boss adds one, only the squad and the host see it, and removing it deletes it', async () => {
    const { body: opened } = await host.call('POST', '/api/host/match', { keepSquads: false, config: { ...practiceConfig(), hunt: false, shooter: true } }) as { body: { code: string } };
    const matchCode = opened.code;
    const boss = (await joinMatch(server.url, { matchCode, name: 'Pic Boss', role: 'gunner', squad: { mode: 'create', name: 'Snappers' } })).body.token as string;
    const { code, id } = Object.values(server.service.engine.state.squads)[0]!;
    const mate = (await joinMatch(server.url, { matchCode, name: 'Pic Mate', role: 'medic', squad: { mode: 'join', code } })).body.token as string;
    const rival = (await joinMatch(server.url, { matchCode, name: 'Pic Rival', role: 'gunner', squad: { mode: 'create', name: 'Others' } })).body.token as string;
    const call = (method: string, path: string, token?: string, body?: Buffer) => fetch(server.url + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'image/jpeg' } : {}) }, body: body && new Uint8Array(body) });
    const photoId = () => server.service.engine.state.squads[id]!.photo?.id;
    const stored = async () => (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM shadows.squad_photos', []))[0]!.n;

    expect((await call('PUT', '/api/photo', undefined, jpeg)).status).toBe(401);
    expect((await call('PUT', '/api/photo', mate, jpeg)).ok).toBe(false);
    expect((await call('PUT', '/api/photo', boss, Buffer.from('<svg onload=alert(1)>'))).ok).toBe(false);
    expect((await call('PUT', '/api/photo', boss, Buffer.concat([jpeg, Buffer.alloc(700_000)]))).ok).toBe(false);
    expect(await stored()).toBe(0);

    expect((await call('PUT', '/api/photo', boss, jpeg)).status).toBe(200);
    const first = photoId()!;
    expect((await call('PUT', '/api/photo', boss, jpeg)).status).toBe(200);
    const second = photoId()!;
    expect(second).not.toBe(first);
    expect(await stored()).toBe(1);

    const seen = await call('GET', `/api/photo/${second}`, mate);
    expect(seen.headers.get('content-type')).toBe('image/jpeg');
    const served = Buffer.from(await seen.arrayBuffer());
    expect(jpeg.includes('Secret Phone')).toBe(true);
    expect(served.includes('Secret Phone')).toBe(false);
    const seenAs = await sharp(served).metadata();
    expect([seenAs.format, seenAs.width, seenAs.height, seenAs.exif]).toEqual(['jpeg', 64, 48, undefined]);
    for (const token of [rival, undefined]) expect((await call('GET', `/api/photo/${second}`, token)).status).toBe(401);
    expect((await fetch(`${server.url}/api/photo/${second}`, { headers: { cookie: host.cookie } })).status).toBe(200);

    await host.call('POST', '/api/host/match', { keepSquads: true });
    expect(photoId()).toBe(second);
    expect((await call('GET', `/api/photo/${second}`, mate)).status).toBe(200);

    expect((await call('DELETE', '/api/photo', mate)).status).toBe(200);
    expect(photoId()).toBeUndefined();
    expect(await stored()).toBe(0);
  });
});
