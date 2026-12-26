import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import type { Role } from '../../src/shared/constants.ts';
import { people } from '../../src/server/engine/radar.ts';
import { hostView } from '../../src/server/engine/view.ts';
import { errorCode, MIN, World } from '../helpers.ts';

/*
 * The five problems that were reproduced on version 1.5.0 (8777d8b), as they were reported. Each of these failed there.
 * The full behaviour of every fix is tested in closures, privacy, qualification, readiness and capacity.
 */
const at = { lat: 12.8, lng: 80.2, accuracyM: 8 };
const share = (w: World, s: Record<Role, string>) => { for (const r of ROLES) w.do(s[r], { type: 'locate', on: true }); };
const world = (config: GameConfigInput = {}) => new World({ hunt: true, eventEverySec: 1800, ...config });

describe('reported on 1.5.0', () => {
  it('1. does not punish a squad whose station closed in the middle of a challenge', () => {
    const w = world({ hunt: false });
    const a = w.squad('Alpha'); w.squad('Bravo');
    w.startLive();
    const { liveAt } = w.engine.state.timeline!;
    w.goTo(liveAt + 29 * MIN);
    for (const r of ROLES) w.scan(a[r], 's-games');
    errorCode(() => w.do(a.scout, { type: 'mission.start', missionId: 'm-games-mines' }));
    w.goTo(liveAt + 30 * MIN + 30_000);
    for (const r of ROLES) w.scan(a[r], 's-atrium');
    w.goTo(liveAt + 37 * MIN);
    expect(ROLES.map((r) => w.engine.player(a[r]).hp)).toEqual([100, 100, 100, 100]);
  });

  it('2. stops showing a position once its owner stops sharing', () => {
    const w = world();
    const a = w.squad('Alpha'); const b = w.squad('Bravo');
    share(w, a); share(w, b);
    w.startLive();
    w.do(a.scout, { type: 'locate', on: true, position: at });
    w.do(a.scout, { type: 'locate', on: false });
    w.pass(3 * MIN);
    expect(people(w.engine).find((p) => p.id === a.scout)!.spot).toBeNull();
  });

  it('3. tells the host when a squad can no longer earn the pass', () => {
    const w = world();
    const a = w.squad('Alpha'); const b = w.squad('Bravo');
    share(w, a); share(w, b);
    w.startLive();
    w.goTo(w.engine.state.timeline!.rings[1]!.at + 10_000);
    const squad = hostView(w.engine).squads.find((s) => s.id === a.id)! as unknown as { outlook?: { state: string } };
    expect(squad.outlook?.state).toBe('impossible');
  });

  it('4. does not start a full match in which nobody is ready', () => {
    const w = world();
    w.squad('Alpha'); w.squad('Bravo');
    expect(errorCode(() => w.host({ type: 'start' }))).toBe('not_ready');
  });

  it('5. never sends more people to a spawn than it holds', () => {
    const w = world({ hunt: false, practice: true });
    for (const c of w.engine.content.campus.checkpoints) (c as { capacity?: number }).capacity = 12;
    for (let i = 0; i < 25; i++) w.squad(`Squad ${i}`);
    // 100 people do not fit on seven spawns of twelve.
    expect(errorCode(() => w.host({ type: 'start' }))).toBe('not_ready');
  });
});
