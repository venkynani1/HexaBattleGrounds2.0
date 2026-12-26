import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import { ROLES } from '../../src/shared/constants.ts';
import { hostView } from '../../src/server/engine/view.ts';
import * as readiness from '../../src/server/engine/readiness.ts';
import { errorCode, World } from '../helpers.ts';

/* A full match starts when every phone has been checked, or when the Game Master says why not. */

function lobby(config: GameConfigInput = {}) {
  const w = new World({ hunt: true, passQrs: 3, ...config });
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  const issues = (id: string) => hostView(w.engine).players.find((p) => p.id === id)!.issues.map((i) => i.key);
  const start = (override?: string) => errorCode(() => w.host({ type: 'start', override }));
  return { w, a, b, issues, start };
}

describe('getting ready', () => {
  it('needs a checked camera and a shared location, in any order', () => {
    const { w, a, issues } = lobby();
    const ready = () => errorCode(() => w.do(a.medic, { type: 'ready', ready: true }));
    expect(issues(a.medic)).toEqual(['location', 'scanner', 'ready']);
    expect(ready()).toBe('location_off');
    w.do(a.medic, { type: 'locate', on: true });
    expect(ready()).toBe('not_checked');
    w.do(a.medic, { type: 'check', camera: 'denied' });
    expect(ready()).toBe('not_checked');
    w.do(a.medic, { type: 'check', camera: 'ok' });
    expect(ready()).toBe('no error');
    expect(issues(a.medic)).toEqual([]);
  });

  it('is lost again when the location, the camera, the role or the phone changes', () => {
    const { w, a, issues, start } = lobby();
    const again = () => { w.readyUp(); expect(issues(a.medic)).toEqual([]); };
    again();
    w.do(a.medic, { type: 'locate', on: false });
    expect(issues(a.medic)).toEqual(['location', 'ready']);
    again();
    w.do(a.medic, { type: 'check', camera: 'denied' });
    expect(issues(a.medic)).toEqual(['scanner', 'ready']);
    again();
    w.engine.setOnline(a.medic, false, w.now);
    expect(issues(a.medic)).toEqual(['offline']);
    expect(start()).toBe('not_ready');
    w.engine.setOnline(a.medic, true, w.now);
    again();
    // A new phone has given no permission and has had no check, whatever the old one had.
    readiness.recheck(w.engine.player(a.medic), { phone: true });
    expect(issues(a.medic)).toEqual(['location', 'scanner', 'ready']);
  });

  it('is asked again of everyone when the rules start to need more of a phone', () => {
    const { w, a, issues } = lobby();
    w.readyUp();
    w.host({ type: 'config', config: { ...w.engine.state.config, passQrs: 4 } });
    expect(issues(a.gunner)).toEqual([]);
    w.host({ type: 'config', config: { ...w.engine.state.config, shooter: false } });
    expect(issues(a.gunner)).toEqual(['ready']);
  });

  it('needs a working camera of The Boss when there is shooting, and typing cannot replace it', () => {
    const { w, a } = lobby({ shooter: true });
    for (const id of [a.gunner, a.scout]) { w.do(id, { type: 'locate', on: true }); w.host({ type: 'allowTyping', playerId: id, allowed: true }); }
    expect(errorCode(() => w.do(a.scout, { type: 'ready', ready: true }))).toBe('no error');
    expect(errorCode(() => w.do(a.gunner, { type: 'ready', ready: true }))).toBe('not_checked');
  });
});

describe('starting', () => {
  it('works once all are ready, with nothing to say about it', () => {
    const { w, start } = lobby();
    expect(start()).toBe('not_ready');
    w.readyUp();
    expect(start()).toBe('no error');
  });

  it('can be forced with a reason. Each gap gets a way to play, and it is all written down', () => {
    const { w, a, b, start } = lobby();
    w.readyUp();
    w.do(a.scout, { type: 'locate', on: false });
    w.do(b.medic, { type: 'check', camera: 'denied' });
    expect(start()).toBe('not_ready');
    expect(start('Two phones have cracked cameras')).toBe('no error');
    const log = w.heard({ host: true }).filter((t) => t.startsWith('Started without'));
    expect(log).toHaveLength(2);
    expect(log.join(' ')).toMatch(/Alpha scout.*QR codes only.*Two phones have cracked cameras/);
    // Nobody was made to share anything.
    expect(w.engine.player(a.scout)).toMatchObject({ sharing: false, excused: true });
    expect(w.engine.player(b.medic).typed).toBe(true);
    expect(errorCode(() => w.scan(a.scout, w.engine.squad(a.id).spawnId!))).toBe('no error');
  });

  it('cannot be forced past what would break the match', () => {
    const { w, a, start } = lobby();
    w.readyUp();
    w.host({ type: 'kick', playerId: a.medic });
    expect(start('Please just start already')).toBe('not_ready');
    const x = lobby({ passQrs: 20 });
    x.w.readyUp();
    expect(x.start('Please just start already')).toBe('not_ready');
  });

  it('does not hold up a practice match', () => {
    const w = new World({ hunt: true, practice: true, allowIncompleteSquads: true, passQrs: 3 });
    w.squad('Alone', ROLES.slice(0, 1));
    expect(errorCode(() => w.host({ type: 'start' }))).toBe('no error');
  });
});
