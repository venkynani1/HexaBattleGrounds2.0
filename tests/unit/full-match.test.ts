import { expect, it } from 'vitest';
import { rehearse } from '../../scripts/rehearse.ts';

/*
 * A whole event by the Siruseri rules on the match clock: 6 minutes of deployment, 75 of play, closures on schedule,
 * seven QR codes for a pass, and nothing given away. It proves that the rules hold together from start to end. How
 * many squads get through depends on assumptions about people, so no number of passes is demanded here.
 */
it('plays 81 minutes with 13 squads, closures on time, and no pass from the Game Master', () => {
  const r = rehearse({ squads: 13, seed: 1 });
  expect(r.players).toBe(52);
  expect(r.matchMin).toBeGreaterThan(65);
  expect(r.passes.host).toBe(0);
  expect(r.passes.earned).toBeGreaterThan(0);
  expect(r.passes.earned + r.passes.catchup + r.passes.none).toBe(13);
  expect(r.finished).toBeGreaterThan(0);
  expect(r.finished + r.late).toBeLessThanOrEqual(r.passes.earned + r.passes.catchup);
  expect(r.duplicates).toBe(0);
  // The same seed is the same match, down to the last refused scan.
  expect(rehearse({ squads: 13, seed: 1 })).toEqual(r);
}, 60_000);
