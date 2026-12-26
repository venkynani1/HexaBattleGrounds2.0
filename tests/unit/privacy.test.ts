import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { people } from '../../src/server/engine/radar.ts';
import { hostView } from '../../src/server/engine/view.ts';
import { errorCode, MIN, World } from '../helpers.ts';

/* Who can see where someone is, and for how long. Checked on what the server sends, not on what a screen shows. */

const HOME = { lat: 12.8, lng: 80.2 };
const place = (east: number, south: number, accuracyM = 8) => ({ lat: HOME.lat - south / 111_195, lng: HOME.lng + east / (111_195 * Math.cos((HOME.lat * Math.PI) / 180)), accuracyM });

function live(config: GameConfigInput = {}) {
  const w = new World({ hunt: true, practice: true, allowIncompleteSquads: true, eventEverySec: 1800, minTravelSec: 0, durationMin: 60, ...config });
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  w.startLive();
  w.do(a.gunner, { type: 'locate', on: true, position: place(0, 0) });
  const row = (id: string) => people(w.engine).find((p) => p.id === id)!;
  /** Everything about a player's own position that leaves the server for anyone. */
  const seen = (id: string) => ({
    rivals: row(id).spot, squad: w.view(a.gunner).squad.members.find((m) => m.id === id)?.spot ?? null, host: hostView(w.engine).players.find((p) => p.id === id)!.place,
  });
  return { w, a, b, row, seen };
}

describe('sharing a position', () => {
  it('needs permission first: a position alone never gives it', () => {
    const { w, a, row } = live({ locationRequired: false });
    expect(w.view(a.scout).me.sharing).toBe(false);
    w.do(a.scout, { type: 'locate', on: true, position: place(30, 0) });
    expect(row(a.scout).spot).toBeNull();
    expect(w.engine.player(a.scout).sharing).toBeFalsy();
  });

  it('stops everywhere the moment it is withdrawn, during play', () => {
    const { w, a, b, seen } = live();
    w.do(a.scout, { type: 'locate', on: true, position: place(40, 20) });
    expect(seen(a.scout).rivals).not.toBeNull();
    expect(seen(a.scout).squad).not.toBeNull();
    w.do(a.scout, { type: 'locate', on: false });
    expect(seen(a.scout)).toEqual({ rivals: null, squad: null, host: null });
    expect(JSON.stringify([w.view(b.scout), w.view(a.gunner), w.view(a.scout)])).not.toContain('"gps":true,"x":40');
    expect(w.engine.player(a.scout).spot).toBeNull();
    expect(w.engine.player(a.scout).place ?? null).toBeNull();
  });

  it('is not brought back by a position that was already on its way', () => {
    const { w, a, seen } = live();
    const { consent } = w.view(a.scout).me;
    w.do(a.scout, { type: 'locate', on: true, position: place(40, 20), consent });
    w.do(a.scout, { type: 'locate', on: false });
    w.do(a.scout, { type: 'locate', on: true, position: place(41, 20), consent });
    expect(seen(a.scout).rivals).toBeNull();
    // Nor does it slip in under a permission that was given later.
    w.do(a.scout, { type: 'locate', on: true });
    w.do(a.scout, { type: 'locate', on: true, position: place(42, 20), consent });
    expect(seen(a.scout).rivals).toBeNull();
    w.do(a.scout, { type: 'locate', on: true, position: place(43, 20), consent: w.view(a.scout).me.consent });
    expect(seen(a.scout).rivals).not.toBeNull();
  });

  it('keeps the check-in that a scan proved, apart from the phone’s position, and only while it counts', () => {
    const { w, a, row } = live({ presenceSec: 300 });
    w.scan(a.scout, 's-games');
    w.do(a.scout, { type: 'locate', on: true, position: place(40, 20) });
    w.do(a.scout, { type: 'locate', on: false });
    expect(row(a.scout)).toMatchObject({ spot: null, qr: { number: w.engine.qrNumber(w.engine.station('s-games')) } });
    expect(w.view(a.scout).me.presence?.stationId).toBe('s-games');
    w.pass(300_001);
    expect(row(a.scout).qr).toBeNull();
  });
});

describe('old positions', () => {
  it('are forgotten on the real clock, also while the match is paused', () => {
    const { w, a, seen } = live({ gpsKeepSec: 120 });
    w.do(a.scout, { type: 'locate', on: true, position: place(40, 20) });
    w.host({ type: 'pause' });
    w.pass(119_000);
    expect(seen(a.scout).rivals).not.toBeNull();
    w.pass(2_000);
    expect(seen(a.scout)).toEqual({ rivals: null, squad: null, host: null });
  });

  it('are forgotten after a disconnection and a restart too', () => {
    const { w, a, seen } = live({ gpsKeepSec: 120 });
    w.do(a.scout, { type: 'locate', on: true, position: place(40, 20) });
    w.engine.setOnline(a.scout, false, w.now);
    w.now += 3 * MIN;
    w.restart();
    expect(seen(a.scout).rivals).toBeNull();
  });

  it('are wiped when the match ends', () => {
    const { w, a } = live();
    w.do(a.scout, { type: 'locate', on: true, position: place(40, 20) });
    w.scan(a.scout, 's-games');
    w.host({ type: 'end' });
    const saved = JSON.stringify(w.engine.state);
    expect(people(w.engine).every((p) => p.spot === null && p.qr === null)).toBe(true);
    expect(hostView(w.engine).players.every((p) => p.place === null && p.station === null)).toBe(true);
    expect(saved).not.toMatch(/"gps":true/);
    expect(saved).not.toContain('"lat"');
  });
});

describe('how exact it is', () => {
  it('rounds what rivals see to a grid, and keeps the squad’s own view exact', () => {
    const { w, a, seen } = live({ rivalGridM: 20 });
    w.do(a.scout, { type: 'locate', on: true, position: place(33, 47) });
    const { rivals, squad } = seen(a.scout);
    expect([rivals!.x % 20, rivals!.y % 20].map(Math.abs)).toEqual([0, 0]);
    expect(squad).toMatchObject({ x: 33, y: 47 });
  });
});

describe('playing with QR codes only', () => {
  it('works from the first scan to the final once the Game Master has excused someone, without a single position', () => {
    const { w, a, row } = live({ passQrs: 1, gatherSec: 0 });
    w.do(a.scout, { type: 'locate', on: false });
    expect(errorCode(() => w.scan(a.scout, 's-atrium'))).toBe('location_off');
    w.host({ type: 'excuseLocation', playerId: a.scout, excused: true });
    w.everyone(a, 's-atrium');
    w.do(a.scout, { type: 'mission.start', missionId: 'm-atrium-code' });
    w.solve(a.decoder, 'm-atrium-code');
    expect(w.view(a.scout).squad.pass?.code).toBeTruthy();
    expect(row(a.scout).spot?.gps ?? false).toBe(false);
    expect(w.engine.player(a.scout).place?.gps ?? false).toBe(false);
  });
});
