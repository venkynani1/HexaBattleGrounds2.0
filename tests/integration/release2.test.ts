import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CampusSchema } from '../../src/shared/campus.ts';
import type { Campus } from '../../src/shared/campus.ts';
import { practiceConfig } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import { mergePeople } from '../../src/shared/protocol.ts';
import type { CampusReport, HostView, PersonPatch, PersonRow } from '../../src/shared/protocol.ts';
import { sampleCampus } from '../../src/shared/sample-campus.ts';
import type { Db } from '../../src/server/db/db.ts';
import { freshDb, HostClient, joinMatch, Phone, SHARED, startServer, until } from '../server.ts';
import type { TestServer } from '../server.ts';

/* What 2.0 adds, over real connections: what actually leaves the server, and what is actually stored. */

let db: Db;
let server: TestServer;
/** With shared servers, half of the phones are on another one. */
let other: TestServer;
let host: HostClient;
let ahead = 0;
const now = () => Date.now() + ahead;
const phones: Record<string, Phone> = {};
const tokens: Record<string, string> = {};
const rows: Record<string, Record<string, PersonRow>> = {};

beforeAll(async () => {
  db = await freshDb();
  server = await startServer(db, now);
  other = SHARED ? await startServer(db, now) : server;
  host = await new HostClient(server.url).login();
  await host.call('PUT', '/api/host/campus', { campus: sampleCampus(), revision: 0 });
});
afterAll(async () => {
  for (const p of Object.values(phones)) p.socket.disconnect();
  await server.stop();
  if (other !== server) await other.stop();
  await db.close();
});

const at = (east: number) => ({ lat: 12.8, lng: 80.2 + east / 108_000, accuracyM: 8 });
const open = async (config: object) => {
  for (const p of Object.values(phones)) p.socket.disconnect();
  // A running match is never replaced, so it has to be ended first.
  await host.command({ type: 'end' });
  const { body } = await host.call<{ code: string }>('POST', '/api/host/match', { keepSquads: false, config: { ...practiceConfig(), minTravelSec: 0, eventEverySec: 1800, ...config } });
  for (const squad of ['Alpha', 'Bravo']) {
    let invite = '';
    for (const [i, role] of ROLES.entries()) {
      const { url } = i % 2 ? other : server;
      const r = await joinMatch(url, { matchCode: body.code, name: `${squad} ${role}`, role, squad: invite ? { mode: 'join', code: invite } : { mode: 'create', name: squad } });
      const key = `${squad}-${role}`;
      tokens[key] = r.body.token;
      const phone = new Phone(url, r.body.token);
      rows[key] = {};
      phone.socket.on('people', (list: PersonPatch[], all: boolean) => { rows[key] = mergePeople(rows[key]!, list, all); });
      phones[key] = await phone.ready();
      invite ||= phone.view.squad.code;
    }
  }
};
const goLive = async () => {
  expect((await host.command({ type: 'start' })).status).toBe(200);
  await host.command({ type: 'skipDeployment' });
  await until(() => Object.values(phones).every((p) => p.view.match.status === 'live'));
};
const hostView = async (): Promise<HostView> => {
  const { io } = await import('socket.io-client');
  const s = io(`${server.url}/host`, { transports: ['websocket'], extraHeaders: { cookie: host.cookie }, forceNew: true });
  const view = await new Promise<HostView>((done) => { s.on('view', done); });
  s.disconnect();
  return view;
};

describe('a withdrawn position', () => {
  it('leaves every phone on every server at once, and nothing of it stays in the database', async () => {
    await open({ hunt: true, passQrs: 2 });
    const scout = phones['Alpha-scout']!;
    const { id } = scout.view.me;
    for (const p of Object.values(phones)) await p.send({ type: 'locate', on: true });
    await goLive();
    await phones['Bravo-gunner']!.send({ type: 'locate', on: true, position: at(0), consent: phones['Bravo-gunner']!.view.me.consent });
    await scout.send({ type: 'locate', on: true, position: at(60), consent: scout.view.me.consent });
    await until(() => Object.values(rows).every((r) => r[id]?.spot), 10_000);
    const began = Date.now();
    await scout.send({ type: 'locate', on: false });
    await until(() => Object.values(rows).every((r) => r[id]?.spot === null));
    expect(Date.now() - began).toBeLessThan(2_500);
    // One that was held up on the way changes nothing.
    await scout.send({ type: 'locate', on: true, position: at(61), consent: 1 });
    await new Promise((r) => { setTimeout(r, 3_000); });
    expect(Object.values(rows).every((r) => r[id]!.spot === null)).toBe(true);
    expect((await hostView()).players.find((p) => p.id === id)!.place).toBeNull();
    await server.service.save?.();
    const player = SHARED ? server.service.engine.state.players[id]! : (await db.query<{ state: { players: Record<string, { spot?: unknown; place?: unknown }> } }>('SELECT state FROM shadows.matches WHERE id = $1', [server.service.engine.state.id]))[0]!.state.players[id]!;
    expect([player.spot ?? null, player.place ?? null]).toEqual([null, null]);
  });

  it('has to be allowed again on a new phone, whatever the old one had allowed', async () => {
    const { id } = phones['Bravo-medic']!.view.me;
    const { body } = await host.call<{ token: string }>('POST', '/api/host/relink', { playerId: id });
    await until(() => phones['Bravo-medic']!.closed === 'replaced');
    const phone = await new Phone(server.url, body.token).ready();
    phones['Bravo-medic'] = phone;
    await until(() => phone.view.me.sharing === false);
    expect(phone.view.me.camera).toBeNull();
  });
});

describe('photos for events', () => {
  const picture = (color: string) => sharp({ create: { width: 2000, height: 1500, channels: 3, background: color } }).withExif({ IFD0: { Make: 'Secret Phone' } }).jpeg({ quality: 40 }).toBuffer();
  const send = (who: string, eventId: string, photoId: string, body: Buffer, type = 'image/jpeg') =>
    fetch(`${who.endsWith('scout') || who.endsWith('medic') ? other.url : server.url}/api/event-photo/${eventId}/${photoId}`, { method: 'PUT', headers: { authorization: `Bearer ${tokens[who]}`, 'content-type': type }, body: new Uint8Array(body) });
  const look = (photoId: string, who?: string) => fetch(`${server.url}/api/event-photo/${photoId}`, { headers: who ? { authorization: `Bearer ${tokens[who]}` } : { cookie: host.cookie } });
  const stored = async () => (await db.query<{ id: string }>('SELECT id FROM shadows.event_photos', [])).map((r) => r.id);
  let eventId = '';
  const first = `alpha-${randomUUID().slice(0, 20)}`;
  const second = `bravo-${randomUUID().slice(0, 20)}`;

  it('are drawn again by the server, kept out of the match, and shown to the squad and the host only', async () => {
    await open({ hunt: false });
    await goLive();
    await host.command({ type: 'event.plan', kind: 'photo', startsInSec: 0, points: 150 });
    await until(() => Object.values(phones).every((p) => p.view.specials.length === 1));
    eventId = phones['Alpha-scout']!.view.specials[0]!.id;
    const bytes = await picture('#884422');
    const r = await send('Alpha-scout', eventId, first, bytes);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ seq: 1 });
    // The answer got lost, so the phone sends the same thing again.
    expect(await (await send('Alpha-scout', eventId, first, bytes)).json()).toEqual({ seq: 1 });
    expect((await send('Bravo-gunner', eventId, second, await picture('#224488'))).status).toBe(200);
    expect((await stored()).sort()).toEqual([first, second].sort());

    const mine = await look(first, 'Alpha-medic');
    expect(mine.headers.get('cache-control')).toContain('no-store');
    const image = Buffer.from(await mine.arrayBuffer());
    expect([bytes.includes('Secret Phone'), image.includes('Secret Phone')]).toEqual([true, false]);
    expect((await sharp(image).metadata()).width).toBe(1280);
    expect((await look(first)).status).toBe(200);
    expect((await look(first, 'Bravo-scout')).status).toBe(404);
    expect((await fetch(`${server.url}/api/event-photo/${first}`)).status).toBe(404);
    const state = JSON.stringify(server.service.engine.state);
    expect(state.length).toBeLessThan(200_000);
    expect((await hostView()).specials[0]!.photos.map((p) => [p.seq, p.squad, p.status])).toEqual([[1, 'Alpha', 'pending'], [2, 'Bravo', 'pending']]);
  });

  it('must really be pictures, and a squad’s second one is refused without being kept', async () => {
    const bad = `x${randomUUID().slice(0, 20)}`;
    for (const body of [Buffer.from('<svg/>'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3_000, 1)])]) expect((await send('Alpha-gunner', eventId, bad, body)).status).toBe(409);
    expect((await send('Alpha-gunner', eventId, bad, await picture('#000000'))).status).toBe(409);
    expect((await send('Alpha-gunner', eventId, 'no', await picture('#000000'))).status).toBe(400);
    expect(await stored()).toHaveLength(2);
  });

  it('give the win to the first that arrived, whichever was judged first', async () => {
    await host.command({ type: 'event.review', photoId: second, approve: true, reason: '' });
    expect((await hostView()).specials[0]!.winners).toEqual([]);
    await host.command({ type: 'event.review', photoId: first, approve: true, reason: '' });
    expect((await hostView()).specials[0]!.winners).toEqual([{ squad: 'Alpha', points: 150 }]);
  });

  it('can be deleted by hand, and are gone for good with the next match or after a day', async () => {
    expect((await host.call('DELETE', '/api/host/event-photos?which=judged')).body).toEqual({ count: 2 });
    expect(await stored()).toEqual([]);
    expect((await look(first)).status).toBe(404);
    const matchId = server.service.engine.state.id;
    await server.repo.addEventPhoto('old-photo', matchId, 's', 'e', Buffer.from('x'));
    await db.query("UPDATE shadows.event_photos SET created_at = now() - interval '25 hours'", []);
    await server.repo.addEventPhoto('new-photo', matchId, 's', 'e', Buffer.from('x'));
    expect(await server.repo.purgeEventPhotos(24, null)).toBe(1);
    await open({ hunt: false });
    expect(await stored()).toEqual([]);
  });
});

describe('campus drafts and versions', () => {
  type Loaded = { campus: Campus; revision: number; codes: Record<string, string> };
  const current = async () => (await host.call<Loaded>('GET', '/api/host/campus')).body;
  const draft = (): Campus => {
    const c = sampleCampus();
    c.name = 'New place'; c.sample = false;
    c.review = { zones: false, stations: false, paths: false, capacity: false, core: false };
    c.checkpoints[2]!.approved = false; c.checkpoints[2]!.capacity = 9; c.checkpoints[2]!.landmark = 'By the big plant'; c.checkpoints[2]!.approach = 'Use the lift on the left';
    c.buildings[0]!.floors[0]!.zones[2]!.restriction = 'office';
    c.checkpoints.pop();
    c.missions = c.missions.filter((m) => m.checkpointId !== 's-plaza' && !m.route.includes('s-plaza'));
    return c;
  };
  let id = '';

  it('keep every field, and change nothing until one is made current', async () => {
    const before = await current();
    id = (await host.call<{ id: string }>('POST', '/api/host/drafts', { campus: draft() })).body.id;
    expect((await host.call('GET', '/api/host/drafts')).body).toMatchObject([{ id, name: 'New place', stations: 9 }]);
    const got = (await host.call<{ campus: Campus; revision: number; report: CampusReport }>('GET', `/api/host/drafts/${id}`)).body;
    expect(got.campus).toEqual(CampusSchema.parse(draft()));
    expect(got.report).toMatchObject({ stations: 9, waiting: 1, removed: ['Plaza fountain'], added: [], postersKept: 9 });
    expect(got.report.review.length).toBeGreaterThanOrEqual(6);
    expect(await current()).toEqual(before);
    const saved = await host.call('PUT', `/api/host/drafts/${id}`, { campus: { ...got.campus, name: 'New place 2' }, revision: got.revision });
    expect(saved.status).toBe(200);
    expect((await host.call('PUT', `/api/host/drafts/${id}`, { campus: got.campus, revision: got.revision })).status).toBe(409);
    expect(await current()).toEqual(before);
  });

  it('become current on request, keep the codes of posters that stay, and can be rolled back with all codes', async () => {
    const before = await current();
    const made = await host.call<Loaded>('POST', `/api/host/drafts/${id}/activate`, { revision: before.revision });
    expect(made.status).toBe(200);
    expect(made.body.campus).toEqual({ ...CampusSchema.parse(draft()), name: 'New place 2' });
    expect(made.body.codes['s-cafe']).toBe(before.codes['s-cafe']);
    expect(made.body.codes['s-plaza']).toBeUndefined();
    // Someone who still has the old page open cannot overwrite it.
    expect((await host.call('PUT', '/api/host/campus', { campus: before.campus, revision: before.revision })).status).toBe(409);
    const [version] = (await host.call<{ id: number; name: string; reason: string }[]>('GET', '/api/host/campus/versions')).body;
    expect(version).toMatchObject({ name: 'Sample campus', reason: 'Replaced by the draft “New place 2”' });
    const back = await host.call<Loaded>('POST', `/api/host/campus/versions/${version!.id}/restore`, { revision: made.body.revision });
    expect(back.body.campus).toEqual(before.campus);
    expect(back.body.codes).toEqual(before.codes);
  });

  it('are for practice only until everything is confirmed on site', async () => {
    const before = await current();
    await host.call('POST', `/api/host/drafts/${id}/activate`, { revision: before.revision });
    const problems = async (config: object) => { await open(config); return (await hostView()).problems.join(' '); };
    expect(await problems({ hunt: false })).not.toMatch(/Not confirmed/);
    expect(await problems({ hunt: false, practice: false, durationMin: 60, deploymentSec: 300, allowIncompleteSquads: false })).toMatch(/Not confirmed on site yet/);
    // The place that still waits for approval is on no phone and takes no scan.
    expect(server.service.engine.openStations().some((c) => c.id === 's-cafe')).toBe(false);
    await open({ hunt: false });
    await host.command({ type: 'start' });
    expect((await host.call('POST', `/api/host/drafts/${id}/activate`, { revision: before.revision + 1 })).status).toBe(409);
    await host.command({ type: 'end' });
  });
});

describe('the action log', () => {
  it('can be searched', async () => {
    await host.command({ type: 'announce', message: 'nothing' });
    const all = (await host.call<{ text: string }[]>('GET', '/api/host/feed')).body;
    const some = (await host.call<{ text: string }[]>('GET', '/api/host/feed?q=deployment')).body;
    expect(some.length).toBeGreaterThan(0);
    expect(some.length).toBeLessThan(all.length);
    expect(some.every((f) => /deploy/i.test(f.text))).toBe(true);
  });
});

it('has progress on disk by the time the phone hears that it counted', async () => {
  await open({ hunt: false });
  await goLive();
  const codes = (await host.call<{ codes: Record<string, string> }>('GET', '/api/host/campus')).body.codes;
  const ack = await phones['Alpha-scout']!.send({ type: 'scan', code: `OSC1:${codes['s-atrium']}` });
  expect(ack.ok).toBe(true);
  // What a server that lost power this moment would find when it starts again.
  const stored = await server.repo.latestMatch();
  const live = SHARED ? server.service.engine.state : stored!.state;
  expect(Object.values(live.squads).find((q) => q.name === 'Alpha')!.score).toBe(10);
});
