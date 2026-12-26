import { describe, expect, it } from 'vitest';
import { CampusSchema, campusProblems, pointInPolygon } from '../../src/shared/campus.ts';
import { sampleCampus } from '../../src/shared/sample-campus.ts';
import { errorCode, MIN, World } from '../helpers.ts';

const live = () => {
  const w = new World();
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  w.startLive();
  return { w, a, b };
};

describe('campus checks', () => {
  it('accepts the sample campus', () => {
    expect(CampusSchema.safeParse(sampleCampus()).success).toBe(true);
    expect(campusProblems(sampleCampus(), 2)).toEqual([]);
  });
  it('never allows play in a restricted area', () => {
    const c = sampleCampus();
    c.checkpoints[0]!.zoneId = 'z-server';
    expect(CampusSchema.safeParse(c).success).toBe(false);
    const d = sampleCampus();
    d.buildings[0]!.floors[0]!.zones.find((z) => z.id === 'z-server')!.spawn = true;
    expect(CampusSchema.safeParse(d).success).toBe(false);
  });
  it('explains what is missing before a match can start', () => {
    const c = sampleCampus();
    for (const b of c.buildings) for (const f of b.floors) for (const z of f.zones) { z.spawn = false; if (z.core) z.closesAtRing = 1; }
    expect(campusProblems(c, 2)).toHaveLength(2);
  });
  it('knows whether a point is inside a zone', () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 5 }, square)).toBe(false);
  });
});

describe('station check-ins', () => {
  it('only accepts the assigned spawn during deployment, and pays each person once', () => {
    const w = new World();
    const a = w.squad('Alpha');
    w.squad('Bravo');
    expect(errorCode(() => w.scan(a.gunner, 's-atrium'))).toBe('not_live');
    w.readyUp();
    w.host({ type: 'start' });
    const spawn = w.view(a.gunner).squad.spawnId!;
    const other = ['s-library', 's-training'].find((s) => s !== spawn)!;
    expect(errorCode(() => w.scan(a.gunner, other))).toBe('wrong_spawn');
    w.scan(a.gunner, spawn);
    w.scan(a.gunner, spawn);
    expect(w.view(a.gunner).squad.score).toBe(25 + 10);
    w.scan(a.medic, spawn);
    expect(w.view(a.gunner).squad.score).toBe(25 + 10 + 25);
  });

  it('pays a squad once per station, however often it scans', () => {
    const { w, a } = live();
    w.scan(a.gunner, 's-library');
    for (let i = 0; i < 5; i++) { w.pass(MIN); w.scan(a.gunner, 's-library'); w.scan(a.scout, 's-library'); }
    expect(w.view(a.gunner).squad.score).toBe(10);
  });

  it('accepts the code typed by hand, in any case', () => {
    const { w, a } = live();
    w.do(a.gunner, { type: 'scan', code: w.engine.content.stationCodes['s-cafe']!.toLowerCase() });
    expect(w.view(a.gunner).me.presence?.stationId).toBe('s-cafe');
  });

  it('lets a check-in lapse after five minutes', () => {
    const { w, a } = live();
    w.scan(a.gunner, 's-cafe');
    w.pass(4.9 * MIN);
    expect(w.view(a.gunner).me.presence).not.toBeNull();
    w.pass(0.2 * MIN);
    expect(w.view(a.gunner).me.presence).toBeNull();
  });

  it('makes players take their time between stations', () => {
    const { w, a } = live();
    w.scan(a.gunner, 's-cafe');
    expect(errorCode(() => w.scan(a.gunner, 's-library'))).toBe('too_soon');
    w.pass(31_000);
    w.scan(a.gunner, 's-library');
  });

  it('locks out someone guessing codes, and tells the host', () => {
    const { w, a } = live();
    w.engine.drain();
    for (let i = 0; i < 5; i++) expect(errorCode(() => w.do(a.gunner, { type: 'scan', code: `GUESS${i}` }))).toBe('bad_code');
    expect(errorCode(() => w.scan(a.gunner, 's-cafe'))).toBe('scan_locked');
    expect(w.engine.drain().some((e) => e.type === 'suspicious' && 'host' in e.to)).toBe(true);
    w.pass(31_000);
    w.scan(a.gunner, 's-cafe');
  });

  it('shuts a station at once when the host closes it', () => {
    const { w, a } = live();
    w.scan(a.gunner, 's-cafe');
    w.host({ type: 'setCheckpoint', checkpointId: 's-cafe', enabled: false });
    expect(w.view(a.gunner).me.presence).toBeNull();
    expect(errorCode(() => w.scan(a.gunner, 's-cafe'))).toBe('closed');
    w.host({ type: 'setCheckpoint', checkpointId: 's-cafe', enabled: true });
    w.scan(a.gunner, 's-cafe');
  });

  it('uses phone location only to refuse a clear mismatch, never to demand it, and does not keep it', () => {
    const { w, a } = live();
    w.engine.station('s-garden').geo = { lat: 12.9716, lng: 77.5946, radiusM: 50 };
    const at = (lat: number, accuracyM = 20) => ({ type: 'scan' as const, code: w.code('s-garden'), position: { lat, lng: 77.5946, accuracyM } });
    expect(errorCode(() => w.do(a.gunner, at(12.99)))).toBe('far_away');
    w.do(a.gunner, at(12.9717));
    w.do(a.scout, at(12.99, 5_000));
    w.scan(a.medic, 's-garden');
    expect(JSON.stringify([w.engine.state, w.engine.drain()])).not.toContain('12.97');
  });
});
