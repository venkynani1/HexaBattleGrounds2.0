import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Campus } from '../../src/shared/campus.ts';
import { practiceConfig } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import { mergePeople } from '../../src/shared/protocol.ts';
import type { PersonPatch, PersonRow } from '../../src/shared/protocol.ts';
import { sampleCampus } from '../../src/shared/sample-campus.ts';
import type { Db } from '../../src/server/db/db.ts';
import { freshDb, HostClient, joinMatch, Phone, startServer, until } from '../server.ts';
import type { TestServer } from '../server.ts';

const HOME = { lat: 12.8, lng: 80.2 };
const spot = (x: number, y: number) => ({ lat: HOME.lat - y / 5 / 111_195, lng: HOME.lng + x / 5 / 111_195 / Math.cos((HOME.lat * Math.PI) / 180) });

function campusOnTheGround(): Campus {
  const campus = sampleCampus();
  const floor = campus.buildings.find((b) => b.outdoor)!.floors[0]!;
  campus.checkpoints.forEach((c, i) => {
    c.number = 40 + i;
    c.clue = `Clue ${i}`;
    if (floor.zones.some((z) => z.id === c.zoneId)) c.geo = { ...spot(c.position.x * floor.aspect, c.position.y), radiusM: 1000 };
  });
  return campus;
}

/* On one server, and on two that share the match, as Vercel may run them. */
describe.each([['one server', false], ['two servers', true]])('the live location game on %s', (_, shared) => {
  let db: Db;
  let servers: TestServer[];
  let host: HostClient;
  const phones: Phone[] = [];
  const maps = new Map<Phone, Map<string, PersonRow>>();

  beforeAll(async () => {
    db = await freshDb();
    servers = [await startServer(db, undefined, { shared })];
    if (shared) servers.push(await startServer(db, undefined, { shared }));
    host = await new HostClient(servers[0]!.url).login();
    await host.call('PUT', '/api/host/campus', { campus: campusOnTheGround(), revision: 0 });
    await host.command({ type: 'config', config: { ...practiceConfig(), minTravelSec: 0, eventEverySec: 1800 } });
  });
  afterAll(async () => {
    for (const p of phones) p.socket.disconnect();
    await Promise.all(servers.map((s) => s.stop()));
    await db.close();
  });

  it('keeps QR numbers and clues with the campus', async () => {
    const { body } = await host.call<{ campus: Campus }>('GET', '/api/host/campus');
    expect(body.campus.checkpoints.map((c) => [c.number, c.clue])).toEqual(campusOnTheGround().checkpoints.map((c) => [c.number, c.clue]));
  });

  it('sends every phone the positions of everyone, and keeps them fresh', async () => {
    const matchCode = servers[0]!.service.engine.state.code;
    for (const [i, squad] of ['Alpha', 'Bravo'].entries()) {
      let invite = '';
      for (const role of ROLES) {
        const { url } = servers[(phones.length + i) % servers.length]!;
        const { body } = await joinMatch(url, { matchCode, name: `${squad} ${role}`, role, squad: invite ? { mode: 'join', code: invite } : { mode: 'create', name: squad } });
        const phone = new Phone(url, body.token);
        const map = new Map<string, PersonRow>();
        phone.socket.on('people', (rows: PersonPatch[], all: boolean) => { const next = mergePeople(Object.fromEntries(map), rows, all); map.clear(); for (const r of Object.values(next)) map.set(r.id, r); });
        await phone.ready();
        maps.set(phone, map);
        phones.push(phone);
        invite ||= phone.view.squad.code;
        expect((await phone.send({ type: 'ready', ready: true })).ok).toBe(false);
        await phone.send({ type: 'locate', on: true });
        expect((await phone.send({ type: 'ready', ready: true })).ok).toBe(true);
      }
    }
    await host.command({ type: 'start' });
    await host.command({ type: 'skipDeployment' });
    for (const [i, phone] of phones.entries()) await phone.send({ type: 'locate', on: true, position: { ...spot(300 + i * 20, 400), accuracyM: 8 } });
    const seesAll = (x: (r: PersonRow) => boolean) => [...maps.values()].every((m) => m.size === 8 && [...m.values()].every(x));
    await until(() => seesAll((r) => r.spot?.gps === true), 8_000);
    const [walker] = phones;
    const before = maps.get(walker!)!.get(walker!.view.me.id)!.spot!.y;
    await walker!.send({ type: 'locate', on: true, position: { ...spot(700, 700), accuracyM: 8 } });
    await until(() => [...maps.values()].every((m) => m.get(walker!.view.me.id)!.spot!.y !== before), 8_000);
  });

  it('lets in only the squad whose pass was scanned, then forgets every position', async () => {
    const [alpha, bravo] = [phones[0]!, phones[4]!];
    await host.command({ type: 'givePass', squadId: alpha.view.squad.id, reason: 'Test of the final' });
    await until(() => Boolean(phones[3]!.view.squad.pass?.code));
    await host.command({ type: 'startFinale' });
    expect((await host.command({ type: 'startChallenge' })).status).not.toBe(200);
    expect((await host.command({ type: 'scanPass', code: alpha.view.squad.pass!.code! })).status).toBe(200);
    expect((await host.command({ type: 'startChallenge' })).status).toBe(200);
    await until(() => alpha.view.core?.stage === 'breach' && phones[3]!.view.core !== null);
    expect(bravo.view.core).toBeNull();
    await host.command({ type: 'end' });
    await until(() => [...maps.values()].every((m) => [...m.values()].every((r) => r.spot === null && r.qr === null)), 8_000);
    const [saved] = await db.query<{ state: unknown }>('SELECT state FROM shadows.matches', []);
    expect(JSON.stringify(saved)).not.toMatch(/"floorId"|"slack"|12\.79|80\.20/);
  });
});
