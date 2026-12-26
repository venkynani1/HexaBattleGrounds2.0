import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { defaultConfig, GameConfigSchema } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import { mostInTime, passPlan } from '../../src/shared/plan.ts';
import { sampleCampus } from '../../src/shared/sample-campus.ts';
import { hostView } from '../../src/server/engine/view.ts';
import { errorCode, MIN, World } from '../helpers.ts';

/* A fair way to the final: what is counted, when it can no longer work, and what a squad can still do then. */

function live(config: GameConfigInput = {}) {
  const w = new World({ hunt: true, eventEverySec: 1800, minTravelSec: 0, passQrs: 3, challengeCooldownSec: 60, presenceSec: 900, wrongDamage: 0, failDamage: 0, ...config });
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  w.startLive();
  const outlook = (s: typeof a) => hostView(w.engine).squads.find((q) => q.id === s.id)!.outlook;
  const pass = (s: typeof a) => w.view(s.gunner).squad.pass!;
  const mission = (stationId: string) => w.engine.missionsAt(stationId).find((m) => m.type !== 'relay' && m.type !== 'question')!.id;
  const solveAt = (s: typeof a, stationId: string) => {
    w.everyone(s, stationId);
    const id = mission(stationId);
    w.do(s.scout, { type: 'mission.start', missionId: id });
    return w.solve(s.decoder, id);
  };
  return { w, a, b, outlook, pass, solveAt };
}

describe('the plan before a match', () => {
  it('finds the most jobs that fit before their deadlines', () => {
    expect(mostInTime([{ need: 5, by: 5 }, { need: 3, by: 6 }, { need: 3, by: 7 }])).toBe(2);
    expect(mostInTime([{ need: 2, by: 10 }, { need: 2, by: 10 }], 7)).toBe(1);
    expect(mostInTime([])).toBe(0);
  });

  it('shows what is open at each closure, and refuses a match in which the pass is out of reach', () => {
    const plan = passPlan(sampleCampus(), defaultConfig());
    expect(plan.stages.map((s) => [s.atMin, s.stations.length])).toEqual([[0, 10], [30, 7], [45, 3], [60, 3]].map((x) => [x[0], expect.any(Number)]));
    expect(plan.stages[1]!.closing.length).toBeGreaterThan(0);
    const campus = sampleCampus();
    for (const c of campus.checkpoints.slice(5)) c.enabled = false;
    expect(passPlan(campus, defaultConfig()).problems.join(' ')).toMatch(/needs 7 solved QR codes, but only [0-5] /);
    expect(passPlan(campus, GameConfigSchema.parse({ ...defaultConfig(), passQrs: 2 })).problems).toEqual([]);
  });
});

describe('the way to the pass', () => {
  it('counts the stations a squad has left, not only how many it has solved', () => {
    const { w, a, b, outlook, solveAt } = live({ passQrs: 5 });
    // Both squads have solved two. Alpha used the ones that close first, Bravo the ones that stay open.
    solveAt(a, 's-games'); solveAt(a, 's-garden');
    solveAt(b, 's-atrium'); solveAt(b, 's-plaza');
    expect(outlook(a).solved).toBe(outlook(b).solved);
    w.goTo(w.engine.state.timeline!.rings[1]!.at + 1_000);
    expect(outlook(a).remaining).toBe(outlook(b).remaining + 2);
    expect(outlook(b).state).toBe('impossible');
  });

  it('never counts a station twice, whatever else is solved there', () => {
    const { w, a, outlook, solveAt } = live();
    solveAt(a, 's-atrium');
    w.pass(61_000);
    w.do(a.scout, { type: 'mission.start', missionId: 'm-atrium-gates' });
    w.solve(a.decoder, 'm-atrium-gates');
    expect(outlook(a).solved).toBe(1);
  });

  it('warns the Game Master about the risk and tells the squad once it is certain, once each', () => {
    const { w, a, outlook } = live();
    w.goTo(w.engine.state.timeline!.finaleAt - 4 * MIN);
    expect(outlook(a).state).toBe('impossible');
    const lines = w.heard({ host: true }).filter((t) => t.startsWith('Alpha') && /pass/.test(t));
    expect(lines.length).toBe(2);
    expect(lines[1]).toMatch(/can no longer earn the pass.*0 of 3/);
    expect(w.heard({ player: a.medic }).filter((t) => /Too few QR codes/.test(t))).toHaveLength(1);
  });

  it('knows that an unfinishable pass is not lost while the match can still be changed by hand', () => {
    const { w, a, outlook } = live();
    w.goTo(w.engine.state.timeline!.rings[1]!.at + 1_000);
    expect(outlook(a).state).not.toBe('impossible');
    for (const id of ['s-stairs', 's-plaza']) w.host({ type: 'setCheckpoint', checkpointId: id, enabled: false });
    expect(outlook(a).state).toBe('impossible');
    w.host({ type: 'setCheckpoint', checkpointId: 's-plaza', enabled: true });
    w.host({ type: 'setCheckpoint', checkpointId: 's-stairs', enabled: true });
    expect(outlook(a).state).not.toBe('impossible');
  });
});

describe('catch-up challenges', () => {
  /** Alpha has nothing solved and three stations left, of which two are now shut. */
  const behind = (config: GameConfigInput = {}) => {
    const x = live(config);
    x.w.goTo(x.w.engine.state.timeline!.rings[1]!.at + 1_000);
    x.w.host({ type: 'setCheckpoint', checkpointId: 's-stairs', enabled: false });
    x.w.everyone(x.a, 's-atrium'); x.w.everyone(x.b, 's-atrium');
    return x;
  };
  const catchUp = (x: ReturnType<typeof behind>) => { x.w.do(x.a.scout, { type: 'catchup.start' }); return x.w.solve(x.a.decoder, 'catchup'); };

  it('are not there while the pass can still be earned', () => {
    const { w, a } = live();
    w.everyone(a, 's-atrium');
    expect(w.view(a.scout).squad.catchUp).toBeNull();
    expect(errorCode(() => w.do(a.scout, { type: 'catchup.start' }))).toBe('not_needed');
  });

  it('make up only for what is missing, are counted apart, and score nothing', () => {
    const x = behind();
    const { w, a, pass, solveAt } = x;
    expect(w.view(a.scout).squad.catchUp).toMatchObject({ left: 1, running: false });
    const { score } = w.engine.squad(a.id);
    expect(catchUp(x).correct).toBe(true);
    expect(w.engine.squad(a.id).score).toBe(score);
    expect(pass(a)).toMatchObject({ solved: 0, credits: 1, code: null });
    expect(w.view(a.scout).squad.catchUp).toBeNull();
    expect(errorCode(() => w.do(a.scout, { type: 'catchup.start' }))).toBe('not_needed');
    // The rest still has to be earned at real QR codes.
    solveAt(a, 's-atrium'); solveAt(a, 's-plaza');
    expect(pass(a)).toMatchObject({ solved: 2, credits: 1, code: expect.any(String) });
    expect(hostView(w.engine).squads.find((q) => q.id === a.id)).toMatchObject({ solved: 2, passSource: 'catchup' });
  });

  it('cost no health when they fail, and make the squad wait before the next one', () => {
    const { w, a } = behind({ failDamage: 20, wrongDamage: 5 });
    w.do(a.scout, { type: 'catchup.start' });
    w.miss(a.decoder, 'catchup');
    const { deadline } = w.engine.squad(a.id).missions.catchup!;
    w.goTo(deadline! + 1);
    expect(w.engine.squad(a.id).missions.catchup).toBeUndefined();
    expect(ROLES.map((r) => w.engine.player(a[r]).hp)).toEqual([100, 100, 100, 100]);
    expect(errorCode(() => w.do(a.scout, { type: 'catchup.start' }))).toBe('cooldown');
  });

  it('are never handed out twice when two people press at once', () => {
    const { w, a } = behind();
    w.do(a.scout, { type: 'catchup.start' });
    expect(errorCode(() => w.do(a.medic, { type: 'catchup.start' }))).toBe('already');
    expect(w.solve(a.decoder, 'catchup').correct).toBe(true);
    expect(errorCode(() => w.do(a.gunner, { type: 'mission.submit', missionId: 'catchup', answer: 'x' }))).toBe('not_running');
    expect(w.engine.squad(a.id).catchup!.credits).toBe(1);
  });

  it('can be switched off, and then the Game Master hears what is left to do', () => {
    const { w, a } = behind({ catchUp: false });
    expect(errorCode(() => w.do(a.scout, { type: 'catchup.start' }))).toBe('off');
    expect(w.heard({ host: true }).join(' ')).toMatch(/Open more stations, or give them a pass/);
  });
});

describe('passes given and earned', () => {
  it('gives exactly one, although two answers arrive in the same moment', () => {
    const { w, a, pass, solveAt } = live({ passQrs: 1 });
    solveAt(a, 's-atrium');
    const { code } = pass(a);
    expect(errorCode(() => w.do(a.gunner, { type: 'mission.submit', missionId: 'm-atrium-code', answer: 'x' }))).toBe('not_running');
    solveAt(a, 's-plaza');
    expect(pass(a).code).toBe(code);
    expect(w.heard({ player: a.medic }).filter((t) => t.startsWith('You earned the pass'))).toHaveLength(1);
  });

  it('lets a pass be scanned once, on time, and says so when it is too late', () => {
    const { w, a, b, pass, solveAt } = live({ passQrs: 1, gatherSec: 60 });
    solveAt(a, 's-atrium'); solveAt(b, 's-plaza');
    const code = pass(a).code!;
    w.host({ type: 'scanPass', code });
    expect(errorCode(() => w.host({ type: 'scanPass', code }))).toBe('already');
    w.host({ type: 'startFinale' });
    w.pass(3 * MIN);
    expect(errorCode(() => w.host({ type: 'scanPass', code: pass(b).code! }))).toBe('too_late');
  });

  it('records why the Game Master gave one, and calls it that everywhere', () => {
    const { w, a } = live();
    w.host({ type: 'givePass', squadId: a.id, reason: 'Their phone broke at QR 4' });
    expect(hostView(w.engine).squads.find((q) => q.id === a.id)).toMatchObject({ passSource: 'host', passReason: 'Their phone broke at QR 4', solved: 0 });
    expect(w.heard({ player: a.scout }).join(' ')).toMatch(/You have the pass/);
    expect(w.heard({ player: a.scout }).join(' ')).not.toMatch(/You earned/);
  });

  it('offers one side mission to squads without a pass, worth less than the final', () => {
    const { w, a, b } = live({ gatherSec: 0 });
    w.host({ type: 'givePass', squadId: b.id, reason: 'For this test' });
    w.host({ type: 'scanPass', code: w.view(b.gunner).squad.pass!.code! });
    w.host({ type: 'startFinale' });
    w.pass(1_000);
    expect(w.view(a.scout).squad.side).toMatchObject({ running: false });
    expect(w.view(b.scout).squad.side).toBeNull();
    const { score } = w.engine.squad(a.id);
    w.do(a.scout, { type: 'side.start' });
    expect(w.solve(a.decoder, 'side').correct).toBe(true);
    expect(w.engine.squad(a.id).score - score).toBe(w.engine.state.config.points.side);
    expect(errorCode(() => w.do(a.scout, { type: 'side.start' }))).toBe('no_side');
    expect(w.engine.state.config.points.side).toBeLessThan(w.engine.state.config.points.coreMinimum);
  });
});

describe('the final standings', () => {
  it('put squads with the same points, final place and knockouts on the same rank', () => {
    const { w, a, b } = live();
    for (const s of [a, b]) w.engine.squad(s.id).score = 300;
    expect(w.engine.board().map((r) => r.rank)).toEqual([1, 1]);
    w.engine.squad(b.id).knockouts = 1;
    expect(w.engine.board().map((r) => [r.name, r.rank])).toEqual([['Bravo', 1], ['Alpha', 2]]);
  });
});
