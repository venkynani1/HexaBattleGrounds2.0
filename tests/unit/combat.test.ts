import { beforeEach, describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { errorCode, MIN, World } from '../helpers.ts';
import type { Note } from '../helpers.ts';

let w: World;
let a: ReturnType<World['squad']>;
let b: ReturnType<World['squad']>;

const begin = (config: GameConfigInput = {}) => {
  w = new World(config);
  a = w.squad('Alpha');
  b = w.squad('Bravo');
  w.startLive();
  for (const s of [a, b]) for (const id of [s.gunner, s.scout, s.decoder, s.medic]) w.scan(id, 's-cafe');
};
beforeEach(() => begin());

const knockOut = (target: string) => {
  for (let i = 0; i < 4; i++) { w.pass(2_000); w.shoot(a.gunner, target); }
  expect(w.view(target).me.hp).toBe(0);
};

describe('shooting', () => {
  it('takes 25 HP and a round per hit, with two seconds between shots', () => {
    expect(w.shoot(a.gunner, b.scout)).toMatchObject({ hit: true, damage: 25, targetHp: 75, ammo: 7 });
    expect(errorCode(() => w.shoot(a.gunner, b.scout))).toBe('cooldown');
    w.pass(2_000);
    expect(w.shoot(a.gunner, b.scout).targetHp).toBe(50);
  });

  it('is for Gunners only', () => {
    for (const id of [a.scout, a.decoder, a.medic]) expect(errorCode(() => w.shoot(id, b.scout))).toBe('wrong_role');
  });

  it('spends a round on every miss', () => {
    expect(w.do(a.gunner, { type: 'fire' })).toMatchObject({ hit: false, ammo: 7 });
    w.pass(2_000);
    expect(w.shoot(a.gunner, a.scout)).toMatchObject({ hit: false, ammo: 6, reason: 'That is your own squad' });
    expect(w.view(a.scout).me.hp).toBe(100);
  });

  it('runs dry after eight rounds and needs four seconds to reload', () => {
    for (let i = 0; i < 8; i++) { w.do(a.gunner, { type: 'fire' }); w.pass(2_000); }
    expect(errorCode(() => w.do(a.gunner, { type: 'fire' }))).toBe('empty');
    w.do(a.gunner, { type: 'reload' });
    w.pass(3_900);
    expect(errorCode(() => w.do(a.gunner, { type: 'fire' }))).toBe('reloading');
    w.pass(100);
    expect(w.shoot(a.gunner, b.scout).hit).toBe(true);
  });

  it('needs shooter and target at the same place, with fresh check-ins', () => {
    w.pass(MIN);
    w.scan(b.scout, 's-library');
    expect(w.shoot(a.gunner, b.scout)).toMatchObject({ hit: false, reason: 'That player is not checked in here' });
    w.pass(5 * MIN);
    expect(errorCode(() => w.shoot(a.gunner, b.medic))).toBe('no_presence');
    w.scan(a.gunner, 's-cafe');
    expect(w.shoot(a.gunner, b.medic).hit).toBe(false);
  });

  it('is off in zones without combat', () => {
    w.pass(MIN);
    w.scan(a.gunner, 's-library');
    w.scan(b.gunner, 's-library');
    expect(errorCode(() => w.shoot(a.gunner, b.gunner))).toBe('no_combat');
  });

  it('spends a shield before health', () => {
    w.engine.player(b.scout).shield = 25;
    expect(w.shoot(a.gunner, b.scout)).toMatchObject({ hit: true, damage: 0, targetHp: 100 });
    w.pass(2_000);
    expect(w.shoot(a.gunner, b.scout).targetHp).toBe(75);
  });

  it('stops while the match is paused, and cooldowns stop with it', () => {
    w.shoot(a.gunner, b.scout);
    w.host({ type: 'pause' });
    w.pass(10 * MIN);
    expect(errorCode(() => w.shoot(a.gunner, b.scout))).toBe('paused');
    w.host({ type: 'resume' });
    expect(errorCode(() => w.shoot(a.gunner, b.scout))).toBe('cooldown');
    w.pass(2_000);
    expect(w.shoot(a.gunner, b.scout).hit).toBe(true);
  });
});

describe('target badges', () => {
  it('rejects a photo of a live badge once it has rotated', () => {
    const photo = w.badge(b.scout);
    w.pass(31_000);
    expect(w.do(a.gunner, { type: 'fire', badge: photo })).toMatchObject({ hit: false, reason: 'That badge has expired' });
  });

  it('rejects forged and altered badges', () => {
    const real = w.badge(b.scout);
    const swapped = real.replace(b.scout, b.medic);
    for (const badge of [swapped, `${real.slice(0, -2)}xx`, 'OSL1:a.b', 'https://example.com']) {
      expect(w.do(a.gunner, { type: 'fire', badge })).toMatchObject({ hit: false });
      w.pass(2_000);
    }
    expect(w.view(b.medic).me.hp).toBe(100);
  });

  it('links one printed badge to one player', () => {
    const [tag, second] = Object.keys(w.engine.content.badgeTags) as [string, string];
    expect(w.do(a.gunner, { type: 'fire', badge: `OST1:${tag}` })).toMatchObject({ hit: false, reason: 'Nobody has linked that badge' });
    w.do(b.scout, { type: 'bindBadge', code: `OST1:${tag}` });
    expect(errorCode(() => w.do(b.medic, { type: 'bindBadge', code: `OST1:${tag}` }))).toBe('badge_taken');
    expect(errorCode(() => w.do(b.scout, { type: 'bindBadge', code: `OST1:${second}` }))).toBe('has_badge');
    w.pass(2_000);
    expect(w.do(a.gunner, { type: 'fire', badge: `OST1:${tag}` })).toMatchObject({ hit: true, targetHp: 75 });
    w.host({ type: 'releaseBadge', playerId: b.scout });
    w.do(b.medic, { type: 'bindBadge', code: tag });
  });

  it('honours the host’s choice of badge', () => {
    begin({ badgeMode: 'printed' });
    expect(errorCode(() => w.badge(b.scout))).toBe('printed_only');
    begin({ badgeMode: 'live' });
    expect(errorCode(() => w.do(b.scout, { type: 'bindBadge', code: 'TAG22221' }))).toBe('live_only');
    expect(w.do(a.gunner, { type: 'fire', badge: `OST1:${Object.keys(w.engine.content.badgeTags)[0]}` })).toMatchObject({ hit: false });
  });
});

describe('knockout and recovery', () => {
  it('returns a player at 50 HP after 45 seconds, briefly protected', () => {
    knockOut(b.scout);
    expect(errorCode(() => w.scan(b.scout, 's-cafe'))).toBe('down');
    w.pass(44_000);
    expect(w.view(b.scout).me.hp).toBe(0);
    w.pass(1_000);
    expect(w.view(b.scout).me.hp).toBe(50);
    expect(w.shoot(a.gunner, b.scout)).toMatchObject({ hit: false, reason: 'Bravo scout is protected for a few seconds' });
    w.pass(10_000);
    expect(w.shoot(a.gunner, b.scout).targetHp).toBe(25);
  });

  it('never eliminates anyone, even when a whole squad is down', () => {
    for (const id of [b.gunner, b.scout, b.decoder, b.medic]) {
      if (w.engine.player(a.gunner).ammo < 4) { w.do(a.gunner, { type: 'reload' }); w.pass(4_000); }
      knockOut(id);
    }
    w.pass(MIN);
    expect(w.view(b.medic).squad.members.every((m) => m.hp === 50)).toBe(true);
  });

  it('scores a knockout, but not the same victim again within five minutes', () => {
    const score = () => w.view(a.gunner).squad.score;
    const start = score();
    knockOut(b.scout);
    expect(score()).toBe(start + 20);
    w.pass(56_000);
    w.do(a.gunner, { type: 'reload' });
    w.pass(4_000);
    w.shoot(a.gunner, b.scout); w.pass(2_000);
    expect(w.shoot(a.gunner, b.scout).knockedOut).toBe(true);
    expect(score()).toBe(start + 20);
  });

  it('lets a Medic heal and revive at the same station, with separate cooldowns', () => {
    const heal = (targetId: string) => w.do<Note>(b.medic, { type: 'heal', targetId });
    const revive = (targetId: string) => w.do<Note>(b.medic, { type: 'revive', targetId });
    expect(errorCode(() => heal(b.scout))).toBe('full_hp');
    expect(errorCode(() => heal(a.scout))).toBe('bad_target');
    expect(errorCode(() => w.do(b.scout, { type: 'heal', targetId: b.scout }))).toBe('wrong_role');
    knockOut(b.scout);
    expect(errorCode(() => heal(b.scout))).toBe('down');
    revive(b.scout);
    expect(w.view(b.scout).me.hp).toBe(50);
    heal(b.scout);
    expect(w.view(b.scout).me.hp).toBe(100);
    w.engine.player(b.decoder).hp = 10;
    expect(errorCode(() => heal(b.decoder))).toBe('cooldown');
    w.pass(45_000);
    heal(b.decoder);
    expect(w.view(b.decoder).me.hp).toBe(60);
    w.pass(MIN);
    w.scan(b.gunner, 's-library');
    w.engine.player(b.gunner).hp = 10;
    expect(errorCode(() => heal(b.gunner))).toBe('not_here');
  });

  it('shortens recovery once for solving the small puzzle', () => {
    knockOut(b.scout);
    const { recovery } = w.engine.player(b.scout);
    expect(w.do<Note>(b.scout, { type: 'recover', answer: '99999' }).correct).toBe(false);
    expect(errorCode(() => w.do(b.scout, { type: 'recover', answer: recovery!.answer }))).toBe('locked');
    w.pass(5_000);
    expect(w.do<Note>(b.scout, { type: 'recover', answer: w.engine.player(b.scout).recovery!.answer }).correct).toBe(true);
    expect(errorCode(() => w.do(b.scout, { type: 'recover', answer: '1' }))).toBe('used');
    w.pass(25_000);
    expect(w.view(b.scout).me.hp).toBe(50);
  });
});

describe('scouting', () => {
  it('counts rivals by zone without naming them', () => {
    expect(errorCode(() => w.do(a.gunner, { type: 'pulse' }))).toBe('wrong_role');
    w.do(a.scout, { type: 'pulse' });
    expect(w.view(a.gunner).pulse!.zones).toEqual([{ zoneId: 'z-cafe', count: 4 }]);
    expect(errorCode(() => w.do(a.scout, { type: 'pulse' }))).toBe('cooldown');
    w.pass(30_000);
    expect(w.view(a.scout).pulse).toBeNull();
    w.pass(MIN);
    w.host({ type: 'triggerEvent', kind: 'blackout' });
    expect(errorCode(() => w.do(a.scout, { type: 'pulse' }))).toBe('jammed');
  });
});
