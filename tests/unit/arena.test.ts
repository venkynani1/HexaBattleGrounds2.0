import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { errorCode, MIN, World } from '../helpers.ts';

/* The badge shooter and recovery, as changed in 2.0. The rules that stayed are tested in combat. */

function live(config: GameConfigInput = {}) {
  const w = new World({ eventEverySec: 1800, minTravelSec: 0, presenceSec: 900, ...config });
  const a = w.squad('Alpha'); const b = w.squad('Bravo');
  w.startLive();
  w.everyone(a, 's-atrium'); w.everyone(b, 's-atrium');
  const fire = (at?: number) => errorCode(() => w.do(a.gunner, { type: 'fire', badge: w.badge(b.scout), at }));
  const down = (id: string) => { while (w.engine.player(id).hp > 0) { w.pass(2_000); if (w.engine.player(a.gunner).ammo === 0) { w.do(a.gunner, { type: 'reload' }); w.pass(4_000); } w.shoot(a.gunner, id); } };
  return { w, a, b, fire, down };
}

describe('shooting', () => {
  it('has the numbers that were asked for', () => {
    const { w } = live();
    expect(w.engine.state.config).toMatchObject({ ammo: 8, fireCooldownSec: 2, reloadSec: 4, damage: 25, recoverySec: 45, recoveryHp: 50 });
  });

  it('refuses a shot that was held up on the way, without using a round', () => {
    const { w, a, b, fire } = live();
    const pressed = w.engine.clock;
    w.now += 4_001;
    expect(fire(pressed)).toBe('stale');
    expect(fire(w.engine.clock + 10_000)).toBe('stale');
    expect(w.engine.player(a.gunner).ammo).toBe(8);
    expect(w.engine.player(b.scout).hp).toBe(100);
    expect(fire(w.engine.clock - 3_000)).toBe('no error');
  });

  it('stops where and while the Game Master says so', () => {
    const { w, a, fire } = live();
    w.host({ type: 'quiet', zoneId: 'z-atrium', startsInSec: 60, lengthSec: 120 });
    expect(fire()).toBe('no error');
    w.pass(60_000);
    expect(fire()).toBe('quiet');
    expect(w.view(a.gunner).me.presence).toMatchObject({ combat: false, quietUntil: expect.any(Number) });
    w.host({ type: 'pause' }); w.pass(10 * MIN); w.host({ type: 'resume' });
    expect(fire()).toBe('quiet');
    w.pass(120_000);
    expect(fire()).toBe('no error');
  });

  it('is off at a crowded station', () => {
    const { w, fire } = live();
    w.engine.state.config.stationCapacity = 8;
    expect(fire()).toBe('crowded');
  });

  it('leaves people alone who do not want to take part, and they cannot shoot either', () => {
    const { w, a, b } = live();
    w.do(b.scout, { type: 'target', on: false });
    expect(w.shoot(a.gunner, b.scout)).toMatchObject({ hit: false, reason: expect.stringMatching(/not taking part/) });
    expect(w.view(b.scout).me.exposed).toBe(false);
    w.do(b.gunner, { type: 'target', on: false });
    w.pass(3_000);
    expect(errorCode(() => w.shoot(b.gunner, a.scout))).toBe('opted_out');
  });
});

describe('getting back up', () => {
  it('always happens by itself after 45 seconds, with 50 HP', () => {
    const { w, b, down } = live();
    down(b.scout);
    w.pass(44_000);
    expect(w.engine.player(b.scout).hp).toBe(0);
    w.pass(1_000);
    expect(w.engine.player(b.scout).hp).toBe(50);
  });

  it('goes faster when two squad mates at that station press together', () => {
    const { w, a, b, down } = live();
    down(b.scout);
    expect(w.view(b.medic).squad.members.find((m) => m.id === b.scout)!.canHelp).toBe(true);
    expect(errorCode(() => w.do(a.scout, { type: 'help', targetId: b.scout }))).toBe('bad_target');
    w.do(b.gunner, { type: 'help', targetId: b.scout });
    w.do(b.gunner, { type: 'help', targetId: b.scout });
    expect(w.engine.player(b.scout).hp).toBe(0);
    w.pass(16_000);
    w.do(b.medic, { type: 'help', targetId: b.scout });
    expect(w.engine.player(b.scout).hp).toBe(0);
    w.do(b.gunner, { type: 'help', targetId: b.scout });
    expect(w.engine.player(b.scout)).toMatchObject({ hp: 50, recoverAt: null });
  });

  it('cannot be helped from somewhere else, or when the rule is off', () => {
    const { w, b, down } = live();
    down(b.scout);
    w.scan(b.medic, 's-cafe');
    expect(errorCode(() => w.do(b.medic, { type: 'help', targetId: b.scout }))).toBe('not_here');
    w.engine.state.config.helpUp = false;
    expect(errorCode(() => w.do(b.gunner, { type: 'help', targetId: b.scout }))).toBe('off');
  });
});

describe('an emergency stop', () => {
  it('holds combat, recovery and cooldowns still, and shows who has seen it', () => {
    const { w, a, b, fire, down } = live();
    down(b.scout);
    const { recoverAt } = w.engine.player(b.scout);
    w.host({ type: 'emergency', message: 'Please stand still' });
    expect(fire()).toBe('paused');
    w.pass(10 * MIN);
    expect(w.engine.player(b.scout)).toMatchObject({ hp: 0, recoverAt });
    expect(w.view(a.medic).me.acked).toBe(false);
    w.do(a.medic, { type: 'ack' });
    expect(w.view(a.medic).me.acked).toBe(true);
    w.host({ type: 'resume' });
    expect(errorCode(() => w.do(a.medic, { type: 'ack' }))).toBe('not_paused');
    // The next stop has to be confirmed again.
    w.pass(1_000);
    w.host({ type: 'emergency', message: '' });
    expect(w.view(a.medic).me.acked).toBe(false);
  });
});
