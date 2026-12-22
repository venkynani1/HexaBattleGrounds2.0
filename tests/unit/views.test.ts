import { expect, it } from 'vitest';
import { ROLES } from '../../src/shared/constants.ts';
import { hostView, campusView } from '../../src/server/engine/view.ts';
import { World } from '../helpers.ts';

/** Everything a phone receives, searched for everything it must not know. */
it('never sends a secret to a phone', () => {
  const w = new World();
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  w.startLive();
  for (const s of [a, b]) for (const r of ROLES) w.scan(s[r], 's-atrium');
  w.do(a.scout, { type: 'mission.start', missionId: 'm-atrium-vault' });
  w.do(a.scout, { type: 'mission.start', missionId: 'm-atrium-roles' });
  w.host({ type: 'triggerEvent', kind: 'broadcast' });
  w.engine.player(a.medic).hp = 25;
  w.shoot(b.gunner, a.medic);

  const { state, content } = w.engine;
  const missions = state.squads[a.id]!.missions;
  const secrets = [
    state.secret,
    ...Object.values(content.stationCodes),
    ...Object.keys(content.badgeTags),
    b.code,
    b.scout,
    missions['m-atrium-vault']!.puzzle!.answers[0]!,
    'roleAnswers',
    'answers',
  ];
  for (const role of ROLES) {
    const text = JSON.stringify(w.view(a[role]));
    for (const secret of secrets) expect(text.includes(secret), `${role} can see ${secret}`).toBe(false);
    expect(text).not.toContain(`"answer"`);
  }
  // A rival's exact position is never revealed, even to a Scout.
  expect(JSON.stringify(w.view(a.scout))).not.toContain('Bravo scout');
  const campus = JSON.stringify(campusView(w.engine));
  for (const secret of [...Object.values(content.stationCodes), 'Mars']) expect(campus).not.toContain(secret);
  expect(JSON.stringify(hostView(w.engine))).not.toContain(state.secret);
});

it('keeps an update small enough for mobile data', () => {
  const w = new World();
  for (let i = 0; i < 25; i++) w.squad(`Squad ${i}`);
  w.startLive();
  const someone = Object.keys(w.engine.state.players)[0]!;
  expect(JSON.stringify(w.view(someone)).length).toBeLessThan(12_000);
});
