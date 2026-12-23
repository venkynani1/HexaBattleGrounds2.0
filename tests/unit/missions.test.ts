import { describe, expect, it } from 'vitest';
import { CampusSchema } from '../../src/shared/campus.ts';
import { rate } from '../../src/shared/boards.ts';
import type { Try } from '../../src/shared/boards.ts';
import { MISSION_TYPES, ROLES } from '../../src/shared/constants.ts';
import { sampleCampus } from '../../src/shared/sample-campus.ts';
import type { Puzzle } from '../../src/server/engine/state.ts';
import { solve } from '../../scripts/solve.ts';
import { makePuzzle, matches, solves } from '../../src/server/engine/puzzles.ts';
import { errorCode, MIN, seeded, World } from '../helpers.ts';
import type { Note } from '../helpers.ts';

type Squad = ReturnType<World['squad']>;

const live = (config = {}) => {
  const w = new World(config);
  const a = w.squad('Alpha');
  const b = w.squad('Bravo');
  w.startLive();
  const all = (s: Squad, station: string) => { for (const r of ROLES) w.scan(s[r], station); };
  const answer = (s: Squad, id: string) => w.engine.state.squads[s.id]!.missions[id]!.puzzle!.answers[0]!;
  const submit = (who: string, missionId: string, text: string) => w.do<Note>(who, { type: 'mission.submit', missionId, answer: text });
  const begin = (who: string, missionId: string) => w.do(who, { type: 'mission.start', missionId });
  return { w, a, b, all, answer, submit, begin };
};

/** What each of the four phones is sent for a puzzle. */
const phones = (p: Puzzle, tries: Try[] = []) => ROLES.map((role) => ({
  shared: p.shared, board: p.board!, tries, parts: p.parts[role] ? [{ role, text: p.parts[role], intel: p.intel?.[role] ?? [] }] : [],
}));
const BOARDS = MISSION_TYPES.filter((t) => t !== 'relay' && t !== 'question');

describe('puzzles', () => {
  for (const type of BOARDS) {
    it(`${type}: can always be solved from what the four phones show, at every difficulty`, () => {
      const r = seeded(11);
      for (let i = 0; i < 45; i++) {
        const puzzle = makePuzzle({ type, difficulty: (i % 3) + 1 }, r)!;
        expect(solves(puzzle, puzzle.answers[0]!), puzzle.answers[0]).toBe(true);
        expect(puzzle.answers[0]!.length).toBeLessThanOrEqual(100);
        expect(puzzle.hints).toHaveLength(type === 'laser' ? 3 : 2);
        for (const role of ROLES) expect(puzzle.parts[role]).toBeTruthy();
        if (type !== 'breaker') { expect(solves(puzzle, solve(phones(puzzle))!)).toBe(true); continue; }
        const tries: Try[] = [];
        for (;;) {
          const guess = solve(phones(puzzle, tries))!;
          if (guess === puzzle.answers[0]) break;
          tries.push({ code: guess, ...rate(puzzle.answers[0]!, guess) });
        }
        expect(tries.length).toBeLessThan((puzzle.board as { tries: number }).tries);
      }
    });
  }

  it('needs all four people: three phones are not enough', () => {
    const r = seeded(3);
    for (const type of ['laser', 'cages', 'mines', 'guards', 'rotor', 'gates', 'getaway'] as const) {
      let lucky = 0;
      for (let i = 0; i < 40; i++) {
        const puzzle = makePuzzle({ type, difficulty: 2 }, r)!;
        let answer: string | null = null;
        try { answer = solve(phones(puzzle).slice(1)); } catch { /* The solver gave up, as a squad would. */ }
        if (answer && solves(puzzle, answer)) lucky += 1;
      }
      expect(lucky, type).toBeLessThan(22);
    }
  });

  it('rejects boards that are not finished, and nonsense', () => {
    const r = seeded(9);
    for (const type of ['gates', 'mines', 'getaway'] as const) {
      const puzzle = makePuzzle({ type, difficulty: 1 }, r)!;
      for (const bad of ['0', '0'.repeat(25), 'ZZ', 'UUUUUUUUUU', '-1', puzzle.answers[0]!.slice(1)]) expect(solves(puzzle, bad), `${type} ${bad}`).toBe(false);
    }
  });

  it('rates a try like a lock should', () => {
    expect(rate('1123', '1123')).toEqual({ exact: 4, near: 0 });
    expect(rate('1123', '3211')).toEqual({ exact: 0, near: 4 });
    expect(rate('1123', '1111')).toEqual({ exact: 2, near: 0 });
    expect(rate('1234', '5566')).toEqual({ exact: 0, near: 0 });
  });

  it('opens campus files from before with the new challenges', () => {
    const old = sampleCampus() as unknown as { missions: { type: string }[] };
    ['vault', 'cipher', 'signal', 'timed', 'roles'].forEach((t, i) => { old.missions[i]!.type = t; });
    expect(CampusSchema.parse(old).missions.slice(0, 5).map((m) => m.type)).toEqual(['breaker', 'rotor', 'rotor', 'gates', 'getaway']);
  });
  it('forgives case, spaces and punctuation, and nothing else', () => {
    expect(matches(['Red Planet'], ' red-planet ')).toBe(true);
    expect(matches(['मंगल'], 'मंगल')).toBe(true);
    expect(matches(['12'], '21')).toBe(false);
    expect(matches(['12'], '--')).toBe(false);
  });
});

describe('running missions', () => {
  it('needs enough of the squad at the right station', () => {
    const { w, a, begin } = live();
    expect(errorCode(() => begin(a.scout, 'm-atrium-code'))).toBe('no_presence');
    w.scan(a.scout, 's-atrium');
    expect(errorCode(() => begin(a.scout, 'm-atrium-code'))).toBe('need_squad');
    expect(errorCode(() => begin(a.scout, 'm-cafe-sums'))).toBe('not_here');
    w.scan(a.medic, 's-atrium');
    begin(a.scout, 'm-atrium-code');
  });

  it('gives each role only its own clue', () => {
    const { w, a, all, begin } = live();
    all(a, 's-atrium');
    begin(a.scout, 'm-atrium-code');
    for (const role of ROLES) {
      const m = w.view(a[role]).missions.find((x) => x.id === 'm-atrium-code')!;
      expect(m.parts.map((p) => p.role)).toEqual([role]);
    }
  });

  it('pays once, resupplies the squad, and cannot be repeated', () => {
    const { w, a, all, begin, answer, submit } = live();
    all(a, 's-atrium');
    w.engine.player(a.medic).hp = 50;
    w.engine.player(a.gunner).ammo = 1;
    begin(a.scout, 'm-atrium-code');
    const before = w.view(a.scout).squad.score;
    const right = answer(a, 'm-atrium-code');
    expect(submit(a.decoder, 'm-atrium-code', right).correct).toBe(true);
    expect(w.view(a.scout).squad.score).toBe(before + 100);
    expect(w.view(a.medic).me.hp).toBe(70);
    expect(w.view(a.gunner).me.ammo).toBe(8);
    expect(errorCode(() => submit(a.decoder, 'm-atrium-code', right))).toBe('not_running');
    expect(errorCode(() => begin(a.scout, 'm-atrium-code'))).toBe('already');
  });

  it('gives different squads different answers', () => {
    const { a, b, all, begin, answer } = live();
    all(a, 's-atrium'); all(b, 's-atrium');
    begin(a.scout, 'm-atrium-code'); begin(b.scout, 'm-atrium-code');
    expect(answer(a, 'm-atrium-code')).not.toBe(answer(b, 'm-atrium-code'));
  });

  it('slows down guessing, and each wrong answer hurts the person who gave it', () => {
    const { w, a, all, begin, submit } = live();
    all(a, 's-cafe');
    begin(a.scout, 'm-cafe-sums');
    for (let i = 0; i < 5; i++) {
      expect(submit(a.gunner, 'm-cafe-sums', 'nope').correct).toBe(false);
      expect(errorCode(() => submit(a.gunner, 'm-cafe-sums', 'nope'))).toBe('locked');
      if (i < 4) w.pass(5_000);
    }
    expect(w.view(a.gunner).me.hp).toBe(75);
    expect(w.view(a.scout).me.hp).toBe(100);
    w.pass(30_000);
    expect(errorCode(() => submit(a.gunner, 'm-cafe-sums', 'nope'))).toBe('locked');
  });

  it('shows everyone how close each try at a code was, and jams after the last one', () => {
    const { w, a, all, begin, answer, submit } = live();
    all(a, 's-atrium');
    begin(a.scout, 'm-atrium-code');
    const right = answer(a, 'm-atrium-code');
    const wrong = right.replace(/^./, (c) => (c === '6' ? '5' : '6'));
    expect(errorCode(() => submit(a.decoder, 'm-atrium-code', '12'))).toBe('bad_code');
    expect(submit(a.decoder, 'm-atrium-code', wrong).note).toContain('4 in place');
    expect(w.view(a.medic).missions.find((m) => m.id === 'm-atrium-code')!.tries).toEqual([{ code: wrong, ...rate(right, wrong) }]);
    expect(w.view(a.decoder).me.hp).toBe(100);
    for (let i = 1; i < 8; i++) { w.pass(3_000); submit(a.decoder, 'm-atrium-code', wrong); }
    expect(w.view(a.medic).missions.find((m) => m.id === 'm-atrium-code')).toMatchObject({ status: 'failed', board: null, tries: [] });
    for (const r of ROLES) expect(w.view(a[r]).me.hp).toBe(80);
  });

  it('can knock a player out, and a shield softens it', () => {
    const { w, a, all, begin } = live();
    all(a, 's-lobby');
    w.engine.player(a.medic).hp = 15;
    w.engine.player(a.scout).shield = 25;
    begin(a.scout, 'm-lobby-laser');
    w.pass(361_000);
    expect(w.view(a.medic).me).toMatchObject({ hp: 0 });
    expect(w.view(a.medic).me.recovery?.prompt).toBeTruthy();
    expect(w.view(a.scout).me).toMatchObject({ hp: 100, shield: 5 });
  });

  it('leaves the code lock to The Hacker, unless that player has been offline for a while', () => {
    const { w, a, all, begin, answer, submit } = live();
    all(a, 's-atrium');
    begin(a.scout, 'm-atrium-code');
    expect(errorCode(() => submit(a.gunner, 'm-atrium-code', '1111'))).toBe('wrong_role');
    w.engine.setOnline(a.decoder, false);
    w.pass(3.1 * MIN);
    const m = w.view(a.gunner).missions.find((x) => x.id === 'm-atrium-code')!;
    expect(m.canSubmit).toBe(true);
    expect(m.parts.map((x) => x.role)).toEqual(['gunner', 'decoder']);
    expect(submit(a.gunner, 'm-atrium-code', answer(a, 'm-atrium-code')).correct).toBe(true);
  });

  it('tells someone who has not arrived that they still have to check in', () => {
    const { w, a, begin } = live();
    for (const id of [a.gunner, a.decoder]) w.scan(id, 's-lobby');
    begin(a.gunner, 'm-lobby-laser');
    const seen = (id: string) => w.view(id).missions.find((m) => m.id === 'm-lobby-laser');
    expect(seen(a.gunner)).toMatchObject({ status: 'active', here: true });
    expect(seen(a.scout)).toMatchObject({ status: 'active', here: false, canSubmit: false });
  });

  it('keeps check-ins alive until the deadline, then fails and offers a fresh one later', () => {
    const { w, a, all, begin, answer, submit } = live();
    all(a, 's-lobby');
    begin(a.scout, 'm-lobby-laser');
    expect(w.view(a.gunner).missions[0]!.here).toBe(true);
    const old = answer(a, 'm-lobby-laser');
    w.pass(359_000);
    expect(w.view(a.gunner).missions[0]!.canSubmit).toBe(true);
    w.pass(2_000);
    expect(errorCode(() => submit(a.gunner, 'm-lobby-laser', old))).toBe('not_running');
    w.pass(5_000);
    w.scan(a.scout, 's-lobby');
    expect(errorCode(() => begin(a.scout, 'm-lobby-laser'))).toBe('cooldown');
    w.pass(3 * MIN);
    w.scan(a.scout, 's-lobby'); w.scan(a.gunner, 's-lobby');
    begin(a.scout, 'm-lobby-laser');
  });

  it('follows a courier route in order', () => {
    const { w, a, begin } = live();
    w.scan(a.scout, 's-terrace');
    begin(a.scout, 'm-terrace-relay');
    w.scan(a.gunner, 's-plaza');
    expect(w.view(a.scout).missions[0]!.route.map((r) => r.done)).toEqual([false, false]);
    w.scan(a.medic, 's-garden');
    w.pass(MIN);
    const before = w.view(a.scout).squad.score;
    w.scan(a.medic, 's-plaza');
    expect(w.view(a.scout).squad.score).toBe(before + 150);
  });

  it('gives a squad one challenge at a time at each station, with a cooldown that other squads do not share', () => {
    const { w, a, b, all, begin, answer, submit } = live({ challengeCooldownSec: 120 });
    all(a, 's-atrium'); all(b, 's-atrium');
    const shown = (id: string) => w.view(id).missions.map((m) => m.id);
    expect(shown(a.scout)).toEqual(['m-atrium-code']);
    expect(w.view(a.scout).missions[0]).toMatchObject({ nth: 1, total: 2, retryAt: null });
    expect(errorCode(() => begin(a.scout, 'm-atrium-gates'))).toBe('not_next');
    begin(a.scout, 'm-atrium-code');
    submit(a.decoder, 'm-atrium-code', answer(a, 'm-atrium-code'));
    expect(shown(a.scout)).toEqual(['m-atrium-gates']);
    expect(w.view(a.scout).series).toEqual({ done: 1, total: 2, readyAt: w.engine.clock + 120_000 });
    expect(errorCode(() => begin(a.scout, 'm-atrium-gates'))).toBe('cooldown');
    expect(w.view(b.scout).series).toEqual({ done: 0, total: 2, readyAt: 0 });
    begin(b.scout, 'm-atrium-code');
    // The wait is for this one QR code. Another one can be played meanwhile.
    w.pass(30_000);
    for (const r of ROLES) w.scan(a[r], 's-lobby');
    begin(a.scout, 'm-lobby-laser');
    w.pass(90_000);
    for (const r of ROLES) w.scan(a[r], 's-atrium');
    begin(a.scout, 'm-atrium-gates');
    submit(a.scout, 'm-atrium-gates', answer(a, 'm-atrium-gates'));
    w.pass(120_000);
    w.scan(a.scout, 's-atrium');
    expect(shown(a.scout)).toEqual(['m-lobby-laser']);
    expect(w.view(a.scout).series).toMatchObject({ done: 2, total: 2 });
  });

  it('accepts any listed answer to a Game Master question', () => {
    const { w, a, begin, submit } = live();
    w.engine.mission('m-library-liars')!.enabled = false;
    w.scan(a.scout, 's-library');
    begin(a.scout, 'm-library-question');
    expect(submit(a.scout, 'm-library-question', 'mars').correct).toBe(true);
  });
});

describe('items', () => {
  it('spends one item for one effect, and only when it would help', () => {
    const { w, a, all, begin } = live();
    all(a, 's-cafe');
    const squad = w.engine.state.squads[a.id]!;
    squad.items = { medkit: 1, shield: 2, ammo: 1, pulse: 1, cipherkey: 1 };
    const use = (who: string, item: 'medkit' | 'shield' | 'ammo' | 'pulse' | 'cipherkey', targetId?: string) => w.do<Note>(who, { type: 'item', item, targetId });
    expect(errorCode(() => use(a.scout, 'medkit', a.gunner))).toBe('wrong_role');
    expect(errorCode(() => use(a.medic, 'medkit', a.gunner))).toBe('full_hp');
    w.engine.player(a.gunner).hp = 40;
    use(a.medic, 'medkit', a.gunner);
    expect(w.view(a.gunner).me.hp).toBe(65);
    expect(errorCode(() => use(a.medic, 'medkit', a.gunner))).toBe('no_item');
    use(a.medic, 'shield');
    expect(errorCode(() => use(a.medic, 'shield'))).toBe('has_shield');
    w.engine.player(a.gunner).ammo = 0;
    use(a.scout, 'ammo');
    expect(w.view(a.gunner).me.ammo).toBe(8);
    expect(errorCode(() => use(a.scout, 'pulse'))).toBe('charged');
    expect(errorCode(() => use(a.decoder, 'cipherkey'))).toBe('no_mission');
    begin(a.scout, 'm-cafe-sums');
    expect(use(a.decoder, 'cipherkey').note).toMatch(/^[A-D][1-4] is [1-4]\.$/);
    expect(squad.items).toEqual({ medkit: 0, shield: 1, ammo: 0, pulse: 1, cipherkey: 0 });
  });
});
