import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import { hostView } from '../../src/server/engine/view.ts';
import { errorCode, MIN, World } from '../helpers.ts';

/* No spawn, station or check-in point gets more people than it holds. */

const SPAWNS = ['s-atrium', 's-stairs', 's-cafe', 's-terrace', 's-games', 's-garden', 's-plaza'];
function crowd(squads: number, config: GameConfigInput = {}, limits: Record<string, number> = {}, zones: Record<string, number> = {}) {
  const w = new World({ stationCapacity: 16, practice: true, allowIncompleteSquads: true, durationMin: 60, eventEverySec: 1800, minTravelSec: 0, ...config });
  const { campus } = w.engine.content;
  for (const c of campus.checkpoints) if (limits[c.id]) c.capacity = limits[c.id];
  for (const z of w.engine.zones()) if (zones[z.id]) z.capacity = zones[z.id];
  const all = Array.from({ length: squads }, (_, i) => w.squad(`Squad ${i}`));
  /** People sent to each spawn, for one group at a time. */
  const sent = (wave: number) => {
    const count: Record<string, number> = {};
    for (const q of Object.values(w.engine.state.squads)) if ((q.wave ?? 0) === wave && q.spawnId) count[q.spawnId] = (count[q.spawnId] ?? 0) + 4;
    return count;
  };
  return { w, all, sent };
}

describe('spawns', () => {
  for (const [people, config] of [[8, {}], [52, {}], [100, {}], [160, { spawnWaves: 2 }]] as const) {
    it(`hold ${people} players${people === 160 ? ' in two groups' : ''} without one of them being over its limit`, () => {
      const { w, sent } = crowd(people / 4, config);
      w.host({ type: 'start' });
      const groups = people === 160 ? [0, 1] : [0];
      const total = groups.flatMap((g) => Object.values(sent(g))).reduce((a, b) => a + b, 0);
      expect(total).toBe(people);
      for (const g of groups) for (const [id, n] of Object.entries(sent(g))) { expect(SPAWNS).toContain(id); expect(n).toBeLessThanOrEqual(16); }
    });
  }

  it('fill uneven places in proportion, and never past a small one', () => {
    const { w, sent } = crowd(20, {}, { 's-atrium': 4, 's-stairs': 4, 's-plaza': 40 });
    w.host({ type: 'start' });
    const n = sent(0);
    expect(n['s-atrium'] ?? 0).toBeLessThanOrEqual(4);
    expect(n['s-stairs'] ?? 0).toBeLessThanOrEqual(4);
    expect(n['s-plaza']).toBeGreaterThan(16);
  });

  it('count two stations in one zone against the room of that zone', () => {
    const { w, sent } = crowd(20, {}, {}, { 'z-atrium': 12 });
    w.host({ type: 'start' });
    expect((sent(0)['s-atrium'] ?? 0) + (sent(0)['s-stairs'] ?? 0)).toBeLessThanOrEqual(12);
    expect(hostView(w.engine).capacity.warnings.join(' ')).toMatch(/Atrium holds 12 people in all, fewer than the 32/);
  });

  it('refuse a match that does not fit, and say what would help', () => {
    const { w } = crowd(29);
    expect(errorCode(() => w.host({ type: 'start' }))).toBe('not_ready');
    const plan = hostView(w.engine).capacity;
    expect(plan).toMatchObject({ squads: 29, people: 116, squadsPerWave: 28, wavesNeeded: 2, waves: 1 });
    expect(plan.problems.join(' ')).toMatch(/room for 28 squads.*but 29 have joined.*in 2 groups/);
  });

  it('are shared out differently in each match, and the same way after a restart', () => {
    const spread = () => { const { w } = crowd(12); w.host({ type: 'start' }); const s = () => JSON.stringify(Object.values(w.engine.state.squads).map((q) => q.spawnId)); const before = s(); w.restart(); expect(s()).toBe(before); return before; };
    expect(new Set([spread(), spread(), spread(), spread()]).size).toBeGreaterThan(1);
  });

  it('let each group walk only in its own time, with the full deployment time for each', () => {
    const { w } = crowd(40, { spawnWaves: 2, deploymentSec: 60 });
    w.host({ type: 'start' });
    const squads = Object.values(w.engine.state.squads);
    const first = squads.find((q) => q.wave === 0)!; const second = squads.find((q) => q.wave === 1)!;
    const who = (q: typeof first) => w.engine.members(q.id)[0]!.id;
    expect(w.view(who(second)).squad.wave).toMatchObject({ number: 2, of: 2, from: 60_000, until: 120_000 });
    expect(w.engine.state.timeline!.liveAt).toBe(120_000);
    w.scan(who(first), first.spawnId!);
    expect(errorCode(() => w.scan(who(second), second.spawnId!))).toBe('wait_turn');
    w.goTo(60_000);
    w.scan(who(second), second.spawnId!);
  });

  it('send squads on when one closes during deployment, and only to where there is room', () => {
    const { w, sent } = crowd(24);
    w.host({ type: 'start' });
    const shut = Object.keys(sent(0)).find((id) => sent(0)[id]! >= 12)!;
    w.host({ type: 'setCheckpoint', checkpointId: shut, enabled: false });
    const after = sent(0);
    expect(after[shut]).toBeUndefined();
    for (const n of Object.values(after)) expect(n).toBeLessThanOrEqual(16);
    expect(Object.values(after).reduce((a, b) => a + b, 0)).toBe(96);
    // With no room left, a squad waits where it is and the Game Master hears about it.
    w.host({ type: 'setCheckpoint', checkpointId: Object.keys(after)[0]!, enabled: false });
    expect(Object.values(w.engine.state.squads).some((q) => q.spawnId === null)).toBe(true);
    expect(w.heard({ host: true }).join(' ')).toMatch(/has no spawn: every open one is full/);
  });

  it('keep the seat of someone who joins late or comes back', () => {
    const { w, all, sent } = crowd(28);
    w.host({ type: 'kick', playerId: all[0]!.medic });
    w.host({ type: 'start' });
    const { spawnId, code } = w.engine.squad(all[0]!.id);
    const p = w.engine.join({ matchCode: w.engine.state.code, name: 'Late', role: 'medic', squad: { mode: 'join', code } });
    w.engine.setOnline(p.id, true, w.now); w.engine.setOnline(p.id, false, w.now); w.engine.setOnline(p.id, true, w.now);
    expect(w.view(p.id).squad.spawnId).toBe(spawnId);
    for (const n of Object.values(sent(0))) expect(n).toBeLessThanOrEqual(16);
  });
});

describe('stations during play', () => {
  const busy = (rule: 'warn' | 'block') => {
    const x = crowd(4, { crowdRule: rule }, { 's-lobby': 8 });
    x.w.host({ type: 'start' });
    x.w.goTo(x.w.engine.state.timeline!.liveAt);
    for (const s of x.all.slice(0, 2)) x.w.everyone(s, 's-lobby');
    return x;
  };

  it('warn, going by recent scans, once a place is full', () => {
    const { w, all } = busy('warn');
    w.pass(1_000);
    expect(hostView(w.engine).stations.find((s) => s.id === 's-lobby')).toMatchObject({ players: 8, capacity: 8, full: true });
    expect(w.heard({ host: true }).filter((t) => /East lobby sofa is full/.test(t))).toHaveLength(1);
    expect(w.scan(all[2]!.scout, 's-lobby').note).toMatch(/full here/);
    w.pass(6 * MIN);
    expect(hostView(w.engine).stations.find((s) => s.id === 's-lobby')).toMatchObject({ players: 0, full: false });
  });

  it('can turn people away instead, except those who are already there', () => {
    const { w, all } = busy('block');
    expect(errorCode(() => w.scan(all[2]!.scout, 's-lobby'))).toBe('crowded');
    expect(errorCode(() => w.scan(all[0]!.scout, 's-lobby'))).toBe('no error');
  });
});

describe('the Core', () => {
  it('gives qualified squads separate check-in points, by how many each one holds', () => {
    const { w, all } = crowd(6, { hunt: true, passQrs: 1 }, { 's-atrium': 8, 's-stairs': 8, 's-plaza': 16 });
    for (const s of all) for (const r of ROLES) w.do(s[r], { type: 'locate', on: true });
    w.host({ type: 'start' });
    w.goTo(w.engine.state.timeline!.liveAt);
    for (const s of all) { w.host({ type: 'givePass', squadId: s.id, reason: 'For this test' }); w.host({ type: 'scanPass', code: w.view(s.gunner).squad.pass!.code! }); }
    const count: Record<string, number> = {};
    for (const s of all) { const id = w.engine.squad(s.id).coreId!; count[id] = (count[id] ?? 0) + 4; }
    expect(count).toEqual({ 's-atrium': expect.any(Number), 's-stairs': expect.any(Number), 's-plaza': expect.any(Number) });
    expect(count['s-atrium']).toBeLessThanOrEqual(8);
    expect(count['s-stairs']).toBeLessThanOrEqual(8);
    expect(w.view(all[0]!.gunner).squad.corePoint).toBeTruthy();
  });
});
