import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import { hostView } from '../../src/server/engine/view.ts';
import { errorCode, MIN, World } from '../helpers.ts';

/* What happens to a challenge when its station closes. The first zone closes 30 minutes into play. */

const LIMIT = 180;
const WALK = 30;
function live(config: GameConfigInput = {}) {
  const w = new World({ eventEverySec: 1800, minTravelSec: 0, levelLimitSec: [LIMIT, LIMIT, LIMIT], walkBufferSec: WALK, presenceSec: 900, ...config });
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  w.startLive();
  const closes = w.engine.state.timeline!.rings[0]!.at;
  const health = (s: typeof a) => ROLES.map((r) => w.engine.player(s[r]).hp);
  const mission = (s: typeof a, id: string) => w.engine.squad(s.id).missions[id];
  return { w, a, b, closes, health, mission };
}
const MINES = 'm-games-mines';

describe('starting a challenge at a station that will close', () => {
  it('is allowed as long as the whole time limit and the walk fit in, to the millisecond', () => {
    const { w, a, b, closes } = live();
    w.goTo(closes - (LIMIT + WALK) * 1000);
    w.everyone(a, 's-games'); w.everyone(b, 's-games');
    w.do(a.scout, { type: 'mission.start', missionId: MINES });
    w.pass(1);
    expect(errorCode(() => w.do(b.scout, { type: 'mission.start', missionId: MINES }))).toBe('closing');
  });

  it('says why not, how long is left, and where to go instead', () => {
    const { w, a, closes } = live();
    w.everyone(a, 's-atrium');
    w.goTo(closes - 2 * MIN);
    w.everyone(a, 's-games');
    const m = w.view(a.scout).missions.find((x) => x.id === MINES)!;
    expect(m.blocked).toMatch(/closes in 2 min 00 s/);
    expect(m.blocked).toMatch(/Try Atrium desk instead/);
    expect(m.closesAt).toBe(closes);
  });

  it('never names a hidden QR code as the alternative', () => {
    const { w, a, closes } = live({ hunt: true });
    w.goTo(closes - 2 * MIN);
    w.everyone(a, 's-games');
    const text = w.view(a.scout).missions[0]!.blocked!;
    for (const c of w.engine.content.campus.checkpoints) if (!w.engine.squad(a.id).visited.includes(c.id) && w.engine.squad(a.id).spawnId !== c.id) expect(text).not.toContain(c.label);
    expect(text).toMatch(/Try /);
  });

  it('refuses a courier route whose last stop closes too soon', () => {
    const { w, a, closes } = live();
    w.goTo(closes - MIN);
    w.everyone(a, 's-terrace');
    expect(errorCode(() => w.do(a.scout, { type: 'mission.start', missionId: 'm-terrace-relay' }))).toBe('closing');
  });
});

describe('a station that closes during a challenge', () => {
  it('counts an answer up to the last moment, and refuses it from the closure on, without harm', () => {
    const { w, a, b, closes, health, mission } = live();
    w.goTo(closes - (LIMIT + WALK) * 1000);
    w.everyone(a, 's-games'); w.everyone(b, 's-games');
    for (const s of [a, b]) w.do(s.scout, { type: 'mission.start', missionId: MINES });
    w.now += LIMIT * 1000;
    // Exactly on the deadline still counts.
    expect(w.solve(a.decoder, MINES).correct).toBe(true);
    expect(mission(a, MINES)?.status).toBe('done');
    w.now += 1;
    expect(errorCode(() => w.do(b.decoder, { type: 'mission.submit', missionId: MINES, answer: 'x' }))).toBe('not_running');
    // Bravo ran out of time at an open station, which is an ordinary failure.
    expect(mission(b, MINES)?.status).toBe('failed');
    expect(Math.max(...health(b))).toBeLessThan(100);
  });

  it('is cancelled for both squads there when the Game Master closes it, with nothing lost', () => {
    const { w, a, b, health, mission } = live();
    w.everyone(a, 's-games'); w.everyone(b, 's-games');
    w.engine.squad(a.id).score = 500;
    for (const s of [a, b]) w.do(s.scout, { type: 'mission.start', missionId: MINES });
    w.do(a.gunner, { type: 'hint', missionId: MINES });
    const before = w.engine.squad(b.id).score;
    w.pass(20_000);
    w.host({ type: 'setCheckpoint', checkpointId: 's-games', enabled: false });
    for (const s of [a, b]) {
      expect(mission(s, MINES)).toBeUndefined();
      expect(health(s)).toEqual([100, 100, 100, 100]);
      expect(w.heard({ player: s.medic }).join(' ')).toMatch(/High score.*cancelled.*Games table has closed.*You lose nothing/);
    }
    expect(w.engine.squad(a.id).score).toBe(500);
    expect(w.engine.squad(b.id).score).toBe(before);
    expect(errorCode(() => w.do(a.decoder, { type: 'mission.submit', missionId: MINES, answer: 'x' }))).toBe('cancelled');
    // No cooldown either: once it is open again the squad can start at once.
    w.host({ type: 'setCheckpoint', checkpointId: 's-games', enabled: true });
    w.everyone(a, 's-games');
    w.do(a.scout, { type: 'mission.start', missionId: MINES });
    expect(hostView(w.engine).tally.find((t) => t.id === MINES)).toMatchObject({ started: 3, cancelled: 2, timeout: 0 });
  });

  it('closes on the clock and not when somebody next asks, even after a long gap between ticks', () => {
    const { w, a, closes, health, mission } = live({ levelLimitSec: [LIMIT, 300, LIMIT] });
    w.goTo(closes - 330_000);
    w.everyone(a, 's-games');
    w.do(a.scout, { type: 'mission.start', missionId: MINES });
    // As if the rules had been looser: the challenge would run on past the closure.
    mission(a, MINES)!.deadline = closes + 60_000;
    w.now += 330_000 + 10 * MIN;
    w.engine.tick(w.now);
    expect(mission(a, MINES)).toBeUndefined();
    expect(health(a)).toEqual([100, 100, 100, 100]);
  });

  it('gives a closure precedence over a deadline that falls on the same moment', () => {
    const { w, a, closes, health, mission } = live();
    w.goTo(closes - (LIMIT + WALK) * 1000);
    w.everyone(a, 's-games');
    w.do(a.scout, { type: 'mission.start', missionId: MINES });
    mission(a, MINES)!.deadline = closes;
    w.goTo(closes);
    expect(mission(a, MINES)).toBeUndefined();
    expect(health(a)).toEqual([100, 100, 100, 100]);
  });

  it('holds everything while paused, and picks up exactly where it was after a restart', () => {
    const { w, a, closes, mission } = live();
    w.goTo(closes - (LIMIT + WALK) * 1000);
    w.everyone(a, 's-games');
    w.do(a.scout, { type: 'mission.start', missionId: MINES });
    const deadline = mission(a, MINES)!.deadline;
    const puzzle = JSON.stringify(mission(a, MINES)!.puzzle);
    w.host({ type: 'emergency', message: 'Fire drill' });
    w.now += 45 * MIN;
    w.restart();
    w.now += 45 * MIN;
    w.engine.tick(w.now);
    expect(w.engine.paused).toBe(true);
    expect(mission(a, MINES)).toMatchObject({ status: 'active', deadline });
    expect(errorCode(() => w.solve(a.decoder, MINES))).toBe('paused');
    w.host({ type: 'resume' });
    expect(JSON.stringify(mission(a, MINES)!.puzzle)).toBe(puzzle);
    expect(w.engine.clock).toBe(closes - (LIMIT + WALK) * 1000);
    // A phone that comes back sees the same challenge with the same time left.
    w.engine.setOnline(a.decoder, false, w.now); w.engine.setOnline(a.decoder, true, w.now);
    expect(w.view(a.decoder).missions.find((m) => m.id === MINES)).toMatchObject({ status: 'active', deadline });
    expect(w.solve(a.decoder, MINES).correct).toBe(true);
  });

  it('cancels a courier route when one of its next stops closes, and keeps one whose stops are behind it', () => {
    const { w, a, b, mission } = live();
    for (const s of [a, b]) { w.everyone(s, 's-terrace'); w.do(s.scout, { type: 'mission.start', missionId: 'm-terrace-relay' }); }
    w.scan(a.scout, 's-garden');
    w.host({ type: 'setCheckpoint', checkpointId: 's-garden', enabled: false });
    expect(mission(a, 'm-terrace-relay')).toMatchObject({ status: 'active', progress: 1 });
    expect(mission(b, 'm-terrace-relay')).toBeUndefined();
  });

  it('cancels, and does not fail, whatever is open when the finale is started early', () => {
    const { w, a, health, mission } = live();
    w.everyone(a, 's-cafe');
    w.do(a.scout, { type: 'mission.start', missionId: 'm-cafe-sums' });
    w.host({ type: 'startFinale' });
    expect(mission(a, 'm-cafe-sums')).toBeUndefined();
    expect(health(a)).toEqual([100, 100, 100, 100]);
  });
});
