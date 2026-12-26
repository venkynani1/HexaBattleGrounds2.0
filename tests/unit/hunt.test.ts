import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import type { Role } from '../../src/shared/constants.ts';
import { fitMap } from '../../src/shared/geo.ts';
import { sampleCampus } from '../../src/shared/sample-campus.ts';
import { stationNumbers } from '../../src/shared/campus.ts';
import { publicName } from '../../src/server/engine/hunt.ts';
import { people } from '../../src/server/engine/radar.ts';
import { campusView, hostView } from '../../src/server/engine/view.ts';
import { errorCode, World } from '../helpers.ts';

const HOME = { lat: 12.8, lng: 80.2 };
/** Metres east and south of a made-up point. */
const spot = (east: number, south: number, accuracyM = 10) => ({
  lat: HOME.lat - south / 111_194.93, lng: HOME.lng + east / (111_194.93 * Math.cos((HOME.lat * Math.PI) / 180)), accuracyM,
});

function hunt(config: GameConfigInput = {}): World {
  const w = new World({ hunt: true, rivalGridM: 0, practice: true, allowIncompleteSquads: true, eventEverySec: 1800, passQrs: 2, minTravelSec: 0, ...config });
  return w;
}
/** Gives the outdoor map real coordinates, at 5 map units to the metre. */
function calibrate(w: World): { floorId: string; aspect: number } {
  const { campus } = w.engine.content;
  const floor = campus.buildings.find((b) => b.outdoor)!.floors[0]!;
  for (const c of campus.checkpoints) {
    if (floor.zones.some((z) => z.id === c.zoneId)) c.geo = { ...spot((c.position.x * floor.aspect) / 5, c.position.y / 5), radiusM: 300 };
  }
  w.engine.setContent(w.engine.content);
  return { floorId: floor.id, aspect: floor.aspect };
}
const share = (w: World, s: Record<Role, string>) => { for (const r of ROLES) w.do(s[r], { type: 'locate', on: true }); };
const complete = (w: World, squadId: string, count: number) => {
  const done = new Set<string>();
  const squad = w.engine.squad(squadId);
  for (const m of w.engine.content.campus.missions) {
    if (done.size >= count || done.has(m.checkpointId) || !m.enabled) continue;
    done.add(m.checkpointId);
    squad.missions[m.id] = { status: 'done', puzzle: null, startedAt: 0, deadline: null, attempts: 0, lockedUntil: 0, retryAt: null, hint: '', progress: 0 };
  }
};
const closingStation = (w: World) => w.engine.content.campus.checkpoints.find((c) => w.engine.zoneOf(c).closesAtRing === 1)!;

describe('fitting a map to the ground', () => {
  it('recovers a turned and scaled map from three points', () => {
    const turn = 0.6;
    const known = [[0, 0], [120, 10], [40, 90]].map(([e, s]) => ({
      position: { x: (300 + 4 * (e! * Math.cos(turn) - s! * Math.sin(turn))) / 1.5, y: 200 + 4 * (e! * Math.sin(turn) + s! * Math.cos(turn)) }, geo: spot(e!, s!),
    }));
    const fit = fitMap(1.5, known)!;
    expect(fit.unitsPerMetre).toBeCloseTo(4, 2);
    expect(fit.errorM).toBeLessThan(0.1);
    const p = fit.place(spot(60, 60));
    expect(p.x).toBeCloseTo((300 + 4 * 60 * (Math.cos(turn) - Math.sin(turn))) / 1.5, 0);
    expect(p.y).toBeCloseTo(200 + 4 * 60 * (Math.sin(turn) + Math.cos(turn)), 0);
  });
  it('refuses too few points, or points too close together', () => {
    expect(fitMap(1, [{ position: { x: 1, y: 1 }, geo: spot(0, 0) }])).toBeNull();
    expect(fitMap(1, [{ position: { x: 1, y: 1 }, geo: spot(0, 0) }, { position: { x: 90, y: 1 }, geo: spot(5, 0) }])).toBeNull();
  });
});

describe('location', () => {
  it('is needed to get ready and to scan, unless the host excuses someone', () => {
    const w = hunt();
    const a = w.squad('Alpha');
    expect(errorCode(() => w.do(a.scout, { type: 'ready', ready: true }))).toBe('location_off');
    // A position on its own is not a permission.
    w.do(a.scout, { type: 'locate', on: true, position: spot(10, 10) });
    expect(errorCode(() => w.do(a.scout, { type: 'ready', ready: true }))).toBe('location_off');
    w.do(a.scout, { type: 'locate', on: true });
    w.do(a.scout, { type: 'ready', ready: true });
    expect(w.engine.player(a.scout).place).toBeUndefined();
    w.startLive();
    w.do(a.medic, { type: 'locate', on: false });
    expect(errorCode(() => w.scan(a.medic, 's-atrium'))).toBe('location_off');
    w.host({ type: 'excuseLocation', playerId: a.medic, excused: true });
    w.scan(a.medic, 's-atrium');
    expect(w.view(a.medic).me.mustShare).toBe(false);
  });

  it('puts everyone on a map of metres, from their phone or from a scan, and learns where the stations are', () => {
    const w = hunt();
    const a = w.squad('Alpha');
    const b = w.squad('Bravo');
    share(w, a); share(w, b);
    w.startLive();
    const row = (id: string) => people(w.engine).find((r) => r.id === id)!;
    const gps = (id: string, east: number, south: number, accuracyM = 10) => w.do(id, { type: 'locate', on: true, position: spot(east, south, accuracyM) });
    // The first phone heard becomes the middle, because nobody has said where the Core is.
    gps(a.gunner, 0, 0);
    gps(b.scout, 40, -30);
    expect(row(b.scout)).toMatchObject({ spot: { x: 40, y: -30, gps: true }, qr: null });
    gps(b.scout, 500, 500, 200);
    expect(row(b.scout).spot).toMatchObject({ x: 40, y: -30 });
    // A scan without a position says which QR code, and nothing about where that is.
    w.scan(b.medic, 's-cafe');
    expect(row(b.medic)).toMatchObject({ spot: null, qr: { number: w.engine.qrNumber(w.engine.station('s-cafe')) } });
    // One scan with a good position teaches the place to everyone who scans there later.
    w.do(a.scout, { type: 'scan', code: w.code('s-cafe'), position: spot(100, 20, 8) });
    w.scan(b.gunner, 's-cafe');
    const near = row(b.gunner).spot!;
    expect(Math.hypot(near.x - 100, near.y - 20)).toBeLessThan(9);
    expect(near.gps).toBe(false);
    // A vague fix does not push someone away from the QR code they have just scanned.
    gps(b.gunner, 160, 20, 60);
    expect(row(b.gunner).spot).toEqual(near);
    // Nobody is told a coordinate, and nothing outlives the match.
    expect(JSON.stringify([people(w.engine), w.view(a.scout)])).not.toMatch(/12\.79|12\.8|80\.2/);
    w.host({ type: 'end' });
    expect(JSON.stringify(w.engine.state)).not.toMatch(/12\.79|12\.8|80\.2/);
    expect(people(w.engine).every((p) => !p.spot && !p.qr)).toBe(true);
  });

  it('lets the circle decide only when it knows where every open station is', () => {
    const w = hunt({ zoneGraceSec: 0, zoneEverySec: 10, zoneRadiusM: 200 });
    const a = w.squad('Alpha');
    share(w, a);
    w.engine.station('s-atrium').geo = { ...spot(0, 0), radiusM: 60 };
    w.startLive();
    const walk = (east: number) => { w.do(a.scout, { type: 'locate', on: true, position: spot(east, 0) }); w.pass(1_000); };
    expect(w.view(a.scout).circle).toMatchObject({ x: 0, y: 0, r: 200 });
    walk(900);
    expect(w.view(a.scout).me.zoneHitAt).toBeNull();
    w.engine.content.campus.checkpoints.forEach((c, i) => { c.geo = { ...spot(i * 10, 0), radiusM: 60 }; });
    expect(w.view(a.scout).circle!.r).toBeLessThan(130);
    walk(900);
    expect(w.view(a.scout).me.zoneHitAt).not.toBeNull();
    walk(20);
    expect(w.view(a.scout).me.zoneHitAt).toBeNull();
  });

  it('names the QR codes that close next once the warning is out', () => {
    const w = hunt();
    const a = w.squad('Alpha');
    share(w, a);
    w.startLive();
    expect(w.view(a.scout).closing).toEqual([]);
    const ring = w.engine.state.timeline!.rings[0]!;
    w.goTo(ring.at - 1_000);
    expect(w.view(a.scout).closing).toContain(w.engine.qrNumber(closingStation(w)));
  });

  it('follows a phone outdoors, ignores vague fixes, and keeps people indoors who are indoors', () => {
    const w = hunt();
    const { floorId, aspect } = calibrate(w);
    const a = w.squad('Alpha');
    share(w, a);
    w.startLive();
    const zone = w.engine.content.campus.buildings.find((x) => x.outdoor)!.floors[0]!.zones.find((z) => z.kind === 'play')!;
    const mid = { x: zone.polygon.reduce((s, p) => s + p.x, 0) / zone.polygon.length, y: zone.polygon.reduce((s, p) => s + p.y, 0) / zone.polygon.length };
    const there = (accuracyM: number) => spot((mid.x * aspect) / 5, mid.y / 5, accuracyM);
    w.do(a.scout, { type: 'locate', on: true, position: there(90) });
    expect(w.engine.player(a.scout).place ?? null).toBeNull();
    w.do(a.scout, { type: 'locate', on: true, position: there(40) });
    expect(w.engine.player(a.scout).place).toMatchObject({ floorId, zoneId: zone.id, gps: true });
    const indoors = w.engine.content.campus.checkpoints.find((c) => c.enabled && w.engine.floorOf(c.zoneId).id !== floorId)!;
    w.scan(a.medic, indoors.id);
    w.do(a.medic, { type: 'locate', on: true, position: there(40) });
    expect(w.engine.player(a.medic).place!.gps).toBe(false);
    w.do(a.medic, { type: 'locate', on: true, position: there(12) });
    expect(w.engine.player(a.medic).place!.gps).toBe(true);
    // Off the edge of the map changes nothing.
    w.do(a.medic, { type: 'locate', on: true, position: spot(90_000, 0) });
    expect(w.engine.player(a.medic).place!.floorId).toBe(floorId);
    w.host({ type: 'end' });
    expect(Object.values(w.engine.state.players).every((p) => !p.place)).toBe(true);
  });
});

describe('hidden QR codes', () => {
  it('keeps every unfound spot off the phone', () => {
    const w = hunt();
    const a = w.squad('Alpha');
    share(w, a);
    w.startLive();
    expect(campusView(w.engine)).toMatchObject({ stations: [], buildings: [] });
    const { spawnId } = w.engine.squad(a.id);
    expect(w.view(a.scout).stations.map((s) => s.id)).toEqual([spawnId]);
    const other = w.engine.content.campus.checkpoints.find((c) => c.enabled && c.id !== spawnId && w.engine.stationOpen(c))!;
    w.host({ type: 'triggerEvent', kind: 'supply_drop', checkpointId: other.id });
    const seen = JSON.stringify([w.view(a.scout), campusView(w.engine), w.engine.drain().filter((x) => !('host' in x.to)).map((x) => x.text)]);
    expect(seen).not.toContain(other.id);
    expect(seen).toContain(publicName(w.engine, other));
    w.scan(a.scout, other.id);
    expect(w.view(a.gunner).stations.find((s) => s.id === other.id)!.spot).toEqual({ number: w.engine.qrNumber(other), label: other.label, where: expect.any(String), landmark: '', approach: '' });
  });

  it('gives The Stalker one clue at a time, and lets the squad aim for it', () => {
    const w = hunt();
    const a = w.squad('Alpha');
    share(w, a);
    for (const c of w.engine.content.campus.checkpoints) c.clue = `Look near ${c.id.length} lamps`;
    w.startLive();
    w.scan(a.scout, 's-atrium');
    const hidden = w.engine.content.campus.checkpoints.find((c) => c.enabled && w.view(a.scout).stations.every((s) => s.id !== c.id))!;
    expect(errorCode(() => w.do(a.scout, { type: 'mark', stationId: hidden.id }))).toBe('no_station');
    expect(errorCode(() => w.do(a.medic, { type: 'pulse' }))).toBe('wrong_role');
    expect(w.do(a.scout, { type: 'pulse' }).note).toMatch(/^Clue: QR \d+ is in .*Look near/);
    expect(errorCode(() => w.do(a.scout, { type: 'pulse' }))).toBe('cooldown');
    const [clue] = w.view(a.medic).squad.clues;
    expect(clue!.missions.length).toBeGreaterThan(0);
    w.do(a.scout, { type: 'mark', stationId: clue!.stationId });
    w.do(a.gunner, { type: 'order', order: 'target' });
    expect(w.view(a.medic).squad.order!.text).toBe(`Go to QR ${clue!.number}`);
    w.scan(a.medic, clue!.stationId);
    expect(w.view(a.medic).squad.clues).toEqual([]);
  });

  it('numbers stations without repeating a number', () => {
    const campus = sampleCampus();
    campus.checkpoints[2]!.number = 1;
    const numbers = [...stationNumbers(campus).values()];
    expect(numbers.slice(0, 4)).toEqual([2, 3, 1, 4]);
    expect(new Set(numbers).size).toBe(numbers.length);
  });
});

describe('outside the zone', () => {
  it('warns, waits, then takes health slowly until the player reaches an open zone', () => {
    const w = hunt({ zoneGraceSec: 60, zoneEverySec: 30, zoneDamage: 5 });
    const a = w.squad('Alpha');
    share(w, a);
    w.startLive();
    w.scan(a.scout, closingStation(w).id);
    w.scan(a.medic, 's-atrium');
    const ring = w.engine.state.timeline!.rings[0]!.at;
    w.goTo(ring + 50_000);
    expect(w.view(a.scout).me).toMatchObject({ hp: 100, zoneHitAt: ring + 60_000 });
    w.goTo(ring + 125_000);
    expect(w.engine.player(a.scout).hp).toBe(85);
    expect(w.engine.player(a.medic).hp).toBe(100);
    expect(hostView(w.engine).players.filter((p) => p.outside).map((p) => p.id)).toEqual([a.scout]);
    w.scan(a.scout, 's-atrium');
    w.goTo(ring + 200_000);
    expect(w.view(a.scout).me).toMatchObject({ hp: 85, zoneHitAt: null });
  });

  it('knocks out someone who stays outside, and starts over after they recover', () => {
    const w = hunt({ zoneGraceSec: 0, zoneEverySec: 10, zoneDamage: 50, recoverySec: 45 });
    const a = w.squad('Alpha');
    share(w, a);
    w.startLive();
    w.scan(a.scout, closingStation(w).id);
    const ring = w.engine.state.timeline!.rings[0]!.at;
    w.goTo(ring + 15_000);
    expect(w.engine.player(a.scout)).toMatchObject({ hp: 0, stats: { downs: 1 } });
    w.pass(45_000);
    expect(w.engine.player(a.scout).hp).toBeGreaterThan(0);
  });

  it('does not hurt anyone while the match is paused', () => {
    const w = hunt({ zoneGraceSec: 0, zoneEverySec: 10 });
    const a = w.squad('Alpha');
    share(w, a);
    w.startLive();
    w.scan(a.scout, closingStation(w).id);
    w.goTo(w.engine.state.timeline!.rings[0]!.at + 5_000);
    const { hp } = w.engine.player(a.scout);
    w.host({ type: 'pause' });
    w.pass(600_000);
    expect(w.engine.player(a.scout).hp).toBe(hp);
  });

  it('draws a circle that only ever gets smaller', () => {
    const w = hunt();
    const a = w.squad('Alpha');
    share(w, a);
    w.engine.station('s-atrium').geo = { ...spot(0, 0), radiusM: 60 };
    w.startLive();
    const first = w.view(a.scout).circle!;
    expect(first.next!.r).toBeLessThanOrEqual(first.r);
    w.goTo(w.engine.state.timeline!.finaleAt);
    const last = w.view(a.scout).circle!;
    expect(last.r).toBeLessThanOrEqual(first.next!.r);
    expect(last.next).toBeNull();
  });
});

describe('the pass', () => {
  it('comes after enough different QR codes, and only a scanned one opens the final challenge', () => {
    const w = hunt({ gatherSec: 60 });
    const a = w.squad('Alpha');
    const b = w.squad('Bravo');
    share(w, a); share(w, b);
    w.startLive();
    w.scan(a.scout, 's-atrium');
    complete(w, a.id, 2);
    // The last one is finished for real, so that the pass comes from play.
    const missions = w.engine.squad(a.id).missions;
    const [id] = Object.keys(missions);
    delete missions[id!];
    expect(w.view(a.scout).squad.pass).toMatchObject({ solved: 1, needed: 2, code: null });
    const def = w.engine.mission(id!)!;
    for (const r of ROLES) w.scan(a[r], def.checkpointId);
    w.do(a.scout, { type: 'mission.start', missionId: id! });
    const puzzle = missions[id!]!.puzzle!;
    w.do(a[puzzle.submitRole ?? 'decoder'], { type: 'mission.submit', missionId: id!, answer: puzzle.answers[0]! });
    const pass = w.view(a.medic).squad.pass!;
    expect(pass).toMatchObject({ solved: 2, scanned: false });
    expect(pass.code).toHaveLength(8);
    expect(JSON.stringify(w.view(b.medic))).not.toContain(pass.code);
    expect(JSON.stringify(hostView(w.engine))).not.toContain(pass.code);

    expect(errorCode(() => w.host({ type: 'scanPass', code: 'OSP1:WRONG222' }))).toBe('bad_pass');
    w.goTo(w.engine.state.timeline!.finaleAt);
    expect(errorCode(() => w.host({ type: 'startChallenge' }))).toBe('no_pass');
    const core = w.engine.openStations()[0]!;
    for (const r of ROLES) { w.scan(a[r], core.id); w.scan(b[r], core.id); }
    expect(w.view(a.gunner).core).toBeNull();
    expect(w.host({ type: 'scanPass', code: `OSP1:${pass.code}` }).note).toContain('Alpha');
    expect(errorCode(() => w.host({ type: 'scanPass', code: pass.code! }))).toBe('already');
    w.host({ type: 'startChallenge' });
    expect(w.view(a.gunner).core).toMatchObject({ stage: 'breach' });
    expect(w.view(b.gunner).core).toBeNull();
    expect(errorCode(() => w.do(b.decoder, { type: 'core.submit', answer: 'X' }))).toBe('not_finale');
  });

  it('starts the final challenge by itself, waiting once for passes that are not scanned yet', () => {
    const w = hunt({ gatherSec: 30, durationMin: 60, finalePercent: 80 });
    const a = w.squad('Alpha');
    const b = w.squad('Bravo');
    share(w, a); share(w, b);
    w.startLive();
    w.host({ type: 'givePass', squadId: a.id, reason: 'Test of the pass' });
    w.host({ type: 'givePass', squadId: b.id, reason: 'Test of the pass' });
    const { finaleAt } = w.engine.state.timeline!;
    w.goTo(finaleAt);
    w.host({ type: 'scanPass', code: w.engine.squad(a.id).pass!.code });
    w.goTo(finaleAt + 40_000);
    expect(w.view(a.scout).match).toMatchObject({ challengeAt: null, challengeDue: finaleAt + 60_000 });
    w.goTo(finaleAt + 61_000);
    expect(w.engine.squad(a.id).core).not.toBeNull();
    expect(w.engine.squad(b.id).core).toBeNull();
    expect(errorCode(() => w.host({ type: 'scanPass', code: w.engine.squad(b.id).pass!.code }))).toBe('too_late');
  });

  it('tells the host when the campus has too few QR codes for the pass', () => {
    const w = hunt({ passQrs: 30 });
    w.squad('Alpha');
    expect(hostView(w.engine).problems.join()).toContain('The pass needs 30');
  });
});
