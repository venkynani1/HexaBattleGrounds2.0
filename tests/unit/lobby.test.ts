import { describe, expect, it } from 'vitest';
import { GameConfigSchema, practiceConfig } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import { JoinSchema } from '../../src/shared/protocol.ts';
import { errorCode, World } from '../helpers.ts';

const join = (w: World, name: string, role: (typeof ROLES)[number], squad: { mode: 'create'; name: string } | { mode: 'join'; code: string }) =>
  w.engine.join({ matchCode: w.engine.state.code, name, role, squad });

describe('squads and roles', () => {
  it('fills a squad with four people in four different roles, and no more', () => {
    const w = new World();
    const a = w.squad('Alpha');
    expect(errorCode(() => join(w, 'Extra', 'scout', { mode: 'join', code: a.code }))).toBe('squad_full');
    expect(w.view(a.gunner).squad.members.map((m) => m.role)).toEqual([...ROLES]);
  });

  it('refuses a second player in the same role', () => {
    const w = new World();
    const a = w.squad('Alpha', ['gunner']);
    expect(errorCode(() => join(w, 'Two', 'gunner', { mode: 'join', code: a.code }))).toBe('role_taken');
    const scout = join(w, 'Two', 'scout', { mode: 'join', code: a.code });
    expect(errorCode(() => w.do(scout.id, { type: 'role', role: 'gunner' }))).toBe('role_taken');
    w.do(scout.id, { type: 'role', role: 'medic' });
    expect(w.view(scout.id).me.role).toBe('medic');
  });

  it('refuses duplicate names, unknown codes and a 41st squad', () => {
    const w = new World();
    for (let i = 0; i < 40; i++) w.squad(`Squad ${i}`);
    expect(Object.keys(w.engine.state.players)).toHaveLength(160);
    expect(errorCode(() => join(w, 'New', 'scout', { mode: 'create', name: 'One more' }))).toBe('full');
    expect(errorCode(() => join(w, 'squad 0 SCOUT', 'scout', { mode: 'create', name: 'X' }))).toBe('name_taken');
    expect(errorCode(() => join(w, 'New', 'scout', { mode: 'join', code: 'ZZZZZZ' }))).toBe('no_squad');
  });

  it('drops a squad once its last member leaves', () => {
    const w = new World();
    const a = w.squad('Alpha', ['gunner']);
    w.do(a.gunner, { type: 'leave' });
    expect(Object.keys(w.engine.state.squads)).toHaveLength(0);
  });

  it('rejects names that carry markup', () => {
    const base = { matchCode: 'ABCDEF', role: 'scout', squad: { mode: 'create', name: 'Alpha' } };
    expect(JoinSchema.safeParse({ ...base, name: '<img src=x>' }).success).toBe(false);
    expect(JoinSchema.safeParse({ ...base, name: 'Zoë O\'Neil' }).success).toBe(true);
    expect(JoinSchema.safeParse({ ...base, name: 'प्रिया' }).success).toBe(true);
  });
});

describe('starting a match', () => {
  it('needs full squads, and at least two of them', () => {
    const w = new World();
    w.squad('Alpha');
    expect(errorCode(() => w.host({ type: 'start' }))).toBe('not_ready');
    const b = w.squad('Bravo', ['gunner', 'scout', 'medic']);
    expect(errorCode(() => w.host({ type: 'start' }))).toBe('not_ready');
    join(w, 'Late', 'decoder', { mode: 'join', code: b.code });
    for (const p of Object.values(w.engine.state.players)) w.engine.setOnline(p.id, true);
    w.readyUp();
    w.host({ type: 'start' });
    expect(w.engine.state.status).toBe('deploy');
  });

  it('spreads spawns evenly across spawn stations', () => {
    const w = new World({ stationCapacity: 20 });
    for (let i = 0; i < 35; i++) w.squad(`Squad ${i}`);
    w.readyUp();
    w.host({ type: 'start' });
    const counts = new Map<string, number>();
    for (const s of Object.values(w.engine.state.squads)) counts.set(s.spawnId!, (counts.get(s.spawnId!) ?? 0) + 1);
    expect(Math.max(...counts.values()) - Math.min(...counts.values())).toBeLessThanOrEqual(1);
  });

  it('locks roles and new squads, but lets a late player fill an empty seat', () => {
    const w = new World(practiceConfig());
    const a = w.squad('Alpha', ['gunner', 'scout']);
    w.host({ type: 'start' });
    expect(errorCode(() => w.do(a.gunner, { type: 'role', role: 'medic' }))).toBe('started');
    expect(errorCode(() => join(w, 'New', 'scout', { mode: 'create', name: 'Bravo' }))).toBe('closed');
    expect(join(w, 'New', 'medic', { mode: 'join', code: a.code }).squadId).toBe(a.id);
  });
});

describe('rules', () => {
  it('holds full matches to 60, 75 or 90 minutes and 5 to 7 minutes of deployment', () => {
    const ok = (c: object) => GameConfigSchema.safeParse(c).success;
    expect([60, 75, 90].every((durationMin) => ok({ durationMin }))).toBe(true);
    expect(ok({ durationMin: 45 })).toBe(false);
    expect(ok({ deploymentSec: 60 })).toBe(false);
    expect(ok({ practice: true, durationMin: 5, deploymentSec: 60 })).toBe(true);
    expect(ok({ ringPercents: [60, 40] })).toBe(false);
    expect(ok({ ringPercents: [85] })).toBe(false);
  });
});
