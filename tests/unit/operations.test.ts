import { describe, expect, it } from 'vitest';
import { ROLES } from '../../src/shared/constants.ts';
import { errorCode, MIN, World } from '../helpers.ts';
import type { Note } from '../helpers.ts';

type Squad = ReturnType<World['squad']>;

const live = (config = {}) => {
  const w = new World(config);
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  w.startLive();
  w.engine.drain();
  return { w, a, b };
};
const all = (w: World, s: Squad, station: string) => { for (const r of ROLES) w.scan(s[r], station); };

describe('phases', () => {
  for (const durationMin of [60, 75, 90]) {
    it(`runs a ${durationMin}-minute match from deployment to results`, () => {
      const w = new World({ durationMin });
      w.squad('Alpha'); w.squad('Bravo');
      w.readyUp();
      w.host({ type: 'start' });
      const seen: Record<string, number> = {};
      while (w.engine.state.status !== 'ended') { seen[w.engine.state.status] ??= w.engine.clock; w.pass(1_000); }
      expect(seen).toEqual({ deploy: 0, live: 6 * MIN, finale: 6 * MIN + durationMin * MIN * 0.8 });
      expect(w.engine.clock).toBe(6 * MIN + durationMin * MIN);
    });
  }

  it('does not count paused time', () => {
    const { w } = live();
    const at = w.engine.clock;
    w.host({ type: 'pause' });
    w.pass(30 * MIN);
    w.host({ type: 'resume' });
    expect(w.engine.clock).toBe(at);
    w.pass(MIN);
    expect(w.engine.clock).toBe(at + MIN);
  });

  it('upgrades a pause to an emergency stop, and clears it on resume', () => {
    const { w, a } = live();
    w.host({ type: 'pause' });
    expect(errorCode(() => w.host({ type: 'pause' }))).toBe('paused');
    w.host({ type: 'emergency', message: '' });
    expect(w.view(a.gunner).clock).toMatchObject({ paused: true, emergency: true });
    w.host({ type: 'resume' });
    expect(w.view(a.gunner).clock).toMatchObject({ paused: false, emergency: false });
  });

  it('can skip deployment without shortening the match', () => {
    const w = new World();
    w.squad('Alpha'); w.squad('Bravo');
    w.readyUp();
    w.host({ type: 'start' });
    w.pass(MIN);
    w.host({ type: 'skipDeployment' });
    const t = w.engine.state.timeline!;
    expect(w.engine.state.status).toBe('live');
    expect(t.endAt - t.liveAt).toBe(75 * MIN);
  });
});

describe('safe zone', () => {
  it('warns five minutes ahead, then closes each ring for good', () => {
    const { w, a } = live();
    const t = w.engine.state.timeline!;
    w.goTo(t.rings[0]!.at - 5 * MIN - 5_000);
    expect(w.engine.drain().some((e) => e.type === 'ring.warning')).toBe(false);
    w.pass(5_000);
    expect(w.engine.drain().filter((e) => e.type === 'ring.warning')).toHaveLength(1);
    w.goTo(t.rings[0]!.at - 1_000);
    w.scan(a.gunner, 's-garden');
    w.pass(1_000);
    expect(w.view(a.gunner).me.presence).toBeNull();
    w.pass(MIN);
    expect(errorCode(() => w.scan(a.gunner, 's-garden'))).toBe('closed');
    w.scan(a.gunner, 's-cafe');
    w.goTo(t.rings[1]!.at);
    w.pass(MIN);
    expect(errorCode(() => w.scan(a.gunner, 's-cafe'))).toBe('closed');
    w.scan(a.gunner, 's-atrium');
  });

  it('never takes health from someone who is walking', () => {
    const { w, a } = live();
    w.goTo(w.engine.state.timeline!.rings[1]!.at + 5 * MIN);
    expect(w.view(a.gunner).me.hp).toBe(100);
  });
});

describe('surprise events', () => {
  it('doubles mission points while the event lasts', () => {
    const { w, a } = live();
    all(w, a, 's-atrium');
    w.host({ type: 'triggerEvent', kind: 'double_points' });
    w.do(a.scout, { type: 'mission.start', missionId: 'm-atrium-code' });
    const before = w.view(a.scout).squad.score;
    w.do(a.decoder, { type: 'mission.submit', missionId: 'm-atrium-code', answer: w.engine.state.squads[a.id]!.missions['m-atrium-code']!.puzzle!.answers[0]! });
    expect(w.view(a.scout).squad.score).toBe(before + 200);
  });

  it('halves Medic cooldowns during a field hospital', () => {
    const { w, a } = live();
    all(w, a, 's-atrium');
    w.host({ type: 'triggerEvent', kind: 'field_hospital' });
    w.engine.player(a.scout).hp = 10;
    w.do(a.medic, { type: 'heal', targetId: a.scout });
    expect(w.view(a.medic).me.skillAt - w.engine.clock).toBe(22_500);
  });

  it('pays each squad once for an open broadcast', () => {
    const { w, a, b } = live();
    w.host({ type: 'triggerEvent', kind: 'broadcast' });
    const { answer } = w.engine.state.events[0]!.puzzle!;
    expect(w.do<Note>(a.medic, { type: 'broadcast', answer: 'zzz' }).correct).toBe(false);
    w.pass(8_000);
    w.do(a.medic, { type: 'broadcast', answer });
    expect(errorCode(() => w.do(a.scout, { type: 'broadcast', answer }))).toBe('already');
    w.do(b.scout, { type: 'broadcast', answer });
    expect(w.view(a.scout).squad.score).toBe(60);
  });

  it('runs on its own schedule through a full match', () => {
    const { w } = live();
    const kinds = new Set<string>();
    while (w.engine.state.status === 'live') { w.pass(5_000); for (const e of w.engine.drain()) kinds.add(e.type); }
    expect(['supply_drop', 'double_points', 'broadcast', 'field_hospital', 'blackout'].filter((k) => kinds.has(k)).length).toBeGreaterThan(1);
  });
});

describe('supply drops', () => {
  it('goes to the first squads to check in, once each', () => {
    const { w, a, b } = live({ supplyClaims: 1 });
    w.host({ type: 'triggerEvent', kind: 'supply_drop', checkpointId: 's-library' });
    const [drop] = w.engine.state.drops;
    expect(errorCode(() => w.do(a.scout, { type: 'drop.claim', dropId: drop!.id }))).toBe('not_here');
    expect(w.scan(a.scout, 's-library').note).toContain('Supply drop: +40');
    expect(w.scan(b.scout, 's-library').note).not.toContain('Supply');
    expect(errorCode(() => w.do(b.scout, { type: 'drop.claim', dropId: drop!.id }))).toBe('gone');
    expect(w.view(a.scout).squad.items.reduce((n, i) => n + i.count, 0)).toBe(3);
  });
  it('can be collected by a squad that is already standing there', () => {
    const { w, a } = live();
    w.scan(a.scout, 's-library');
    w.host({ type: 'triggerEvent', kind: 'supply_drop', checkpointId: 's-library' });
    w.do(a.scout, { type: 'drop.claim', dropId: w.engine.state.drops[0]!.id });
    expect(w.view(a.scout).squad.score).toBe(50);
  });
});

describe('finale', () => {
  const finale = () => {
    const x = live();
    x.w.host({ type: 'startFinale' });
    return x;
  };
  const code = (w: World, s: Squad) => w.engine.state.squads[s.id]!.core!.puzzle.answers[0]!;
  const capture = (w: World, s: Squad) => {
    all(w, s, 's-atrium');
    w.do(s.gunner, { type: 'core.submit', answer: code(w, s) });
    for (const r of ['gunner', 'scout', 'decoder'] as const) w.do(s[r], { type: 'core.sync' });
    w.do(s.gunner, { type: 'core.submit', answer: code(w, s) });
  };

  it('closes everything but the Core and ends station missions', () => {
    const { w, a } = finale();
    expect(w.engine.openStations().map((s) => s.id)).toEqual(['s-atrium', 's-stairs', 's-plaza']);
    w.scan(a.gunner, 's-atrium');
    expect(errorCode(() => w.do(a.gunner, { type: 'mission.start', missionId: 'm-atrium-code' }))).toBe('finale');
  });

  it('needs three people for each stage, and works across several Core stations', () => {
    const { w, a } = finale();
    w.scan(a.gunner, 's-atrium');
    w.scan(a.scout, 's-plaza');
    expect(errorCode(() => w.do(a.gunner, { type: 'core.submit', answer: code(w, a) }))).toBe('need_squad');
    expect(errorCode(() => w.do(a.gunner, { type: 'core.sync' }))).toBe('wrong_stage');
    w.scan(a.decoder, 's-stairs');
    w.do(a.gunner, { type: 'core.submit', answer: code(w, a) });
    w.do(a.gunner, { type: 'core.sync' });
    w.do(a.gunner, { type: 'core.sync' });
    w.pass(16_000);
    w.do(a.scout, { type: 'core.sync' });
    w.do(a.decoder, { type: 'core.sync' });
    expect(w.view(a.gunner).core!.stage).toBe('sync');
    w.do(a.gunner, { type: 'core.sync' });
    expect(w.view(a.gunner).core!.stage).toBe('decode');
    expect(errorCode(() => w.do(a.decoder, { type: 'core.submit', answer: code(w, a) }))).toBe('wrong_role');
    w.do(a.gunner, { type: 'core.submit', answer: code(w, a) });
    expect(w.view(a.gunner).core).toMatchObject({ stage: 'captured', place: 1, award: 500 });
  });

  it('pays the first squad most, and ends once every squad has captured the Core', () => {
    const { w, a, b } = finale();
    capture(w, b);
    expect(w.engine.state.status).toBe('finale');
    capture(w, a);
    expect(w.engine.state.status).toBe('ended');
    const [first, second] = w.engine.board();
    expect(first).toMatchObject({ name: 'Bravo', core: 1, rank: 1 });
    expect(second).toMatchObject({ name: 'Alpha', core: 2, rank: 2 });
    expect(first!.score - second!.score).toBe(50);
  });

  it('shares a rank only on a true tie', () => {
    const { w, a } = live();
    expect(w.engine.board().map((r) => r.rank)).toEqual([1, 1]);
    w.engine.state.squads[a.id]!.knockouts = 1;
    expect(w.engine.board().map((r) => r.rank)).toEqual([1, 2]);
  });
});
