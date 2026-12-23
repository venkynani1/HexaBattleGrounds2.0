import { describe, expect, it } from 'vitest';
import { ROLE_INFO, ROLES, SHOOTER } from '../../src/shared/constants.ts';
import type { Role } from '../../src/shared/constants.ts';
import type { PlayerCommand } from '../../src/shared/protocol.ts';
import { Engine } from '../../src/server/engine/engine.ts';
import { hostView } from '../../src/server/engine/view.ts';
import { errorCode, MIN, World } from './../helpers.ts';
import type { Note } from './../helpers.ts';

function live() {
  const w = new World({ practice: true, allowIncompleteSquads: true, deploymentSec: 5, minTravelSec: 0, eventEverySec: 1800 });
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  w.startLive();
  const squad = w.engine.state.squads[a.id]!;
  const all = (station: string) => { for (const r of ROLES) w.scan(a[r], station); };
  const answer = (id: string) => squad.missions[id]!.puzzle!.answers[0]!;
  return { w, a, b, squad, all, answer };
}

describe('the four roles', () => {
  it('have their official names, over ids that stored matches already use', () => {
    expect(ROLES.map((r) => [r, ROLE_INFO[r].name])).toEqual([['gunner', 'The Boss'], ['scout', 'The Stalker'], ['decoder', 'The Hacker'], ['medic', 'The Clutch']]);
    expect(ROLE_INFO[SHOOTER].abilities).toContain('Camera shooter');
  });

  it('are unique within a squad: joining, switching and being moved cannot double one up', () => {
    const w = new World();
    const a = w.squad('Alpha', ['gunner', 'scout']);
    const b = w.squad('Bravo');
    const join = (role: Role) => w.engine.join({ matchCode: w.engine.state.code, name: `New ${role}`, role, squad: { mode: 'join', code: a.code } });
    for (const role of ['gunner', 'scout'] as const) expect(errorCode(() => join(role))).toBe('role_taken');
    expect(errorCode(() => w.do(a.scout, { type: 'role', role: 'gunner' }))).toBe('role_taken');
    expect(errorCode(() => w.host({ type: 'movePlayer', playerId: b.gunner, squadId: a.id, role: 'gunner' }))).toBe('role_taken');
    join('decoder'); join('medic');
    expect(w.engine.members(a.id).map((m) => m.role)).toEqual([...ROLES]);
    expect(errorCode(() => w.host({ type: 'movePlayer', playerId: b.medic, squadId: a.id, role: 'medic' }))).toBe('squad_full');
  });

  it('numbers squads in the order they form and never reuses a number that is still taken', () => {
    const w = new World();
    const a = w.squad('Alpha'); const b = w.squad('Bravo');
    expect([w.view(a.gunner).squad.number, w.view(b.gunner).squad.number]).toEqual([1, 2]);
    for (const r of ROLES) w.do(a[r], { type: 'leave' });
    expect(w.view(w.squad('Charlie').gunner).squad.number).toBe(3);
  });

  it('keep their own abilities to themselves', () => {
    const { w, a, all } = live();
    all('s-atrium');
    const only: [Role, PlayerCommand][] = [
      ['gunner', { type: 'fire' }], ['gunner', { type: 'reload' }], ['gunner', { type: 'order', order: 'hold' }], ['gunner', { type: 'hint' }],
      ['scout', { type: 'pulse' }], ['scout', { type: 'mark', stationId: 's-cafe' }],
      ['decoder', { type: 'override' }],
      ['medic', { type: 'heal', targetId: a.gunner }], ['medic', { type: 'revive', targetId: a.gunner }], ['medic', { type: 'support.start' }],
    ];
    for (const [owner, command] of only) {
      for (const r of ROLES) {
        const code = errorCode(() => w.do(a[r], command));
        if (r === owner) expect(code, `${r} ${command.type}`).not.toBe('wrong_role');
        else expect(code, `${r} ${command.type}`).toBe('wrong_role');
      }
    }
  });
});

describe('The Boss', () => {
  it('buys up to two hints with squad points, and never the whole answer', () => {
    const { w, a, squad, all, answer } = live();
    all('s-atrium');
    w.do(a.scout, { type: 'mission.start', missionId: 'm-atrium-vault' });
    squad.score = 65;
    const buy = () => w.do<Note>(a.gunner, { type: 'hint', missionId: 'm-atrium-vault' });
    const right = answer('m-atrium-vault');
    expect(buy().note).toContain(`${right[0]} _ _ _`);
    expect(squad.score).toBe(35);
    expect(buy().note).toContain(`${right[0]} ${right[1]} _ _`);
    squad.score = 500;
    expect(errorCode(buy)).toBe('no_hint');
    expect(squad.score).toBe(500);
    expect(w.view(a.medic).missions.find((m) => m.id === 'm-atrium-vault')).toMatchObject({ hintsLeft: 0, hint: expect.stringContaining('_ _') as string });
  });

  it('cannot spend points the squad does not have, or pay when nothing is open', () => {
    const { w, a, squad, all } = live();
    all('s-atrium');
    squad.score = 100;
    expect(errorCode(() => w.do(a.gunner, { type: 'hint' }))).toBe('no_mission');
    w.do(a.scout, { type: 'mission.start', missionId: 'm-atrium-vault' });
    squad.score = 29;
    expect(errorCode(() => w.do(a.gunner, { type: 'hint' }))).toBe('low_score');
    expect(squad.score).toBe(29);
  });

  it('sees the squad’s progress and sends orders to all four phones', () => {
    const { w, a, b } = live();
    w.scan(a.gunner, 's-atrium');
    expect(w.view(a.gunner).progress).toMatchObject({ done: 0, visited: 1 });
    expect(w.view(a.medic).progress).toBeNull();
    expect(errorCode(() => w.do(a.gunner, { type: 'order', order: 'target' }))).toBe('no_target');
    w.do(a.gunner, { type: 'order', order: 'regroup' });
    for (const r of ROLES) expect(w.view(a[r]).squad.order?.text).toContain('Regroup at');
    expect(w.view(b.gunner).squad.order).toBeNull();
    expect(errorCode(() => w.do(a.gunner, { type: 'order', order: 'hold' }))).toBe('too_soon');
  });
});

describe('The Stalker', () => {
  it('alone knows what waits at new stations, and marks one for everyone', () => {
    const { w, a, b } = live();
    const at = (who: string) => w.view(who).stations.find((s) => s.id === 's-library')!.missions;
    expect(at(a.scout)).not.toBeNull();
    expect(at(a.gunner)).toBeNull();
    w.do(a.scout, { type: 'mark', stationId: 's-library' });
    expect(w.view(a.medic).squad.marked).toBe('s-library');
    expect(w.view(b.medic).squad.marked).toBeNull();
    w.do(a.gunner, { type: 'order', order: 'target' });
    w.do(a.scout, { type: 'mark', stationId: null });
    expect(w.view(a.medic).squad.marked).toBeNull();
    expect(errorCode(() => w.do(a.scout, { type: 'mark', stationId: 'nowhere' }))).toBe('no_station');
  });
});

describe('The Hacker', () => {
  it('opens the lock after a wrong answer, once per cooldown', () => {
    const { w, a, all } = live();
    all('s-atrium');
    expect(errorCode(() => w.do(a.decoder, { type: 'override' }))).toBe('no_lock');
    w.do(a.scout, { type: 'mission.start', missionId: 'm-atrium-vault' });
    const guess = () => w.do(a.gunner, { type: 'mission.submit', missionId: 'm-atrium-vault', answer: '0000' });
    guess();
    expect(errorCode(guess)).toBe('locked');
    w.do(a.decoder, { type: 'override' });
    guess();
    expect(errorCode(() => w.do(a.decoder, { type: 'override' }))).toBe('cooldown');
    w.pass(2 * MIN);
    guess();
    w.do(a.decoder, { type: 'override' });
  });
});

describe('The Clutch', () => {
  it('runs a recovery mission that heals the people beside them and finds a medkit', () => {
    const { w, a, squad, all } = live();
    expect(errorCode(() => w.do(a.medic, { type: 'support.start' }))).toBe('no_presence');
    all('s-atrium');
    w.scan(a.scout, 's-library');
    for (const r of ROLES) w.engine.player(a[r]).hp = r === 'decoder' ? 0 : 50;
    w.do(a.medic, { type: 'support.start' });
    expect(w.view(a.medic).support?.prompt).toBeTruthy();
    expect(w.view(a.gunner).support).toBeNull();
    expect(JSON.stringify(w.view(a.medic))).not.toContain('"answer"');
    expect(w.do<Note>(a.medic, { type: 'support.submit', answer: 'nonsense' }).correct).toBe(false);
    w.pass(8_000);
    squad.items = {};
    expect(w.do<Note>(a.medic, { type: 'support.submit', answer: squad.support!.puzzle!.answer }).correct).toBe(true);
    expect(ROLES.map((r) => w.engine.player(a[r]).hp)).toEqual([80, 50, 0, 80]);
    expect(squad.items).toEqual({ medkit: 1 });
    expect(errorCode(() => w.do(a.medic, { type: 'support.start' }))).toBe('cooldown');
  });
});

describe('a missing teammate', () => {
  it('has their duties taken over, but not their weapon, pulse or healing', () => {
    const { w, a, all } = live();
    all('s-atrium');
    for (const r of ['scout', 'decoder', 'medic'] as const) w.engine.setOnline(a[r], false);
    w.pass(3 * MIN + 1_000);
    w.scan(a.gunner, 's-atrium');
    expect(w.view(a.gunner).squad.absent).toEqual(['scout', 'decoder', 'medic']);
    w.do(a.gunner, { type: 'mark', stationId: 's-cafe' });
    w.do(a.gunner, { type: 'support.start' });
    expect(errorCode(() => w.do(a.gunner, { type: 'pulse' }))).toBe('wrong_role');
    expect(errorCode(() => w.do(a.gunner, { type: 'heal', targetId: a.gunner }))).toBe('wrong_role');
  });
});

describe('a match saved before the roles changed', () => {
  it('loads with its players, roles and scores, and plays on', () => {
    const { w, a, squad } = live();
    squad.score = 120;
    const old = JSON.parse(JSON.stringify(w.engine.state)) as Record<string, never> & typeof w.engine.state;
    for (const q of Object.values(old.squads)) { delete q.number; delete q.order; delete q.marked; delete q.support; delete q.photo; }
    for (const key of ['supportHeal', 'supportCooldownSec', 'overrideCooldownSec', 'postTags']) delete (old.config as Record<string, unknown>)[key];
    delete (old.config.points as Record<string, unknown>).hint;
    const before = JSON.stringify(old.players);
    w.engine = new Engine(old, w.engine.content);
    w.engine.tick(w.now);
    expect(JSON.stringify(w.engine.state.players)).toBe(before);
    expect(w.view(a.gunner)).toMatchObject({ me: { role: 'gunner' }, squad: { number: 1, score: 120, order: null, marked: null, photo: null } });
    expect(w.engine.state.config.points.hint).toBe(30);
    expect(hostView(w.engine).squads.map((q) => q.number)).toEqual([1, 2]);
    for (const r of ROLES) w.scan(a[r], 's-atrium');
    w.do(a.gunner, { type: 'order', order: 'hold' });
  });
});
