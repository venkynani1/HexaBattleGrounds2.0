import { describe, expect, it } from 'vitest';
import type { MissionDef } from '../../src/shared/campus.ts';
import { ROLES } from '../../src/shared/constants.ts';
import type { Role } from '../../src/shared/constants.ts';
import { makePuzzle, matches } from '../../src/server/engine/puzzles.ts';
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

/** Solves each puzzle from the four roles' text alone, to prove that players are told enough. */
const solvers: Record<string, (p: Record<Role, string>, shared: string) => string> = {
  vault(p, shared) {
    const value: Record<string, number> = {};
    for (let pass = 0; pass < 4; pass++) {
      for (const text of Object.values(p)) {
        const [glyph] = text;
        const sum = /= (\d+)(?: \+ (\d+))?/.exec(text);
        const equal = /equals (.)/.exec(text);
        const gap = /is (\d+) (more|less) than (.)/.exec(text);
        if (sum) value[glyph!] = Number(sum[1]) + Number(sum[2] ?? 0);
        if (equal && (equal[1] ?? '') in value) value[glyph!] = value[equal[1]!]!;
        if (gap && (gap[3] ?? '') in value) value[glyph!] = value[gap[3]!]! + Number(gap[1]) * (gap[2] === 'more' ? 1 : -1);
      }
    }
    return shared.split(': ')[1]!.split(' ').map((g) => value[g]).join('');
  },
  cipher(p) {
    const text = p.decoder.split(': ')[1]!;
    const key = /key word is (\w+)/.exec(p.scout)?.[1];
    const by = Number(/back by (\d+)/.exec(p.scout)?.[1] ?? 0);
    const plain = [...text].map((c, i) => String.fromCharCode(((c.charCodeAt(0) - 65 - (key ? key.charCodeAt(i % key.length) - 65 : by) + 52) % 26) + 65));
    return (p.medic.includes('backwards') ? plain.reverse() : plain).join('');
  },
  signal(p) {
    const t = ROLES.map((r) => Number(/is (\d+)/.exec(p[r])![1]));
    if (t[2] === t[0]! + t[1]! && t[3] === t[1]! + t[2]) return String(t[2] + t[3]);
    const step = t[2]! - 2 * t[1]! + t[0]!;
    return String(t[3]! + (t[3]! - t[2]!) + step);
  },
  timed(p) {
    const n = ROLES.map((r) => Number(/(\d+)/.exec(p[r])![1]));
    return String(n[0]! * n[1]! - n[2]! + n[3]!);
  },
};

describe('puzzles', () => {
  for (const type of ['vault', 'cipher', 'signal', 'timed'] as const) {
    it(`${type}: can be solved from the four clues, at every difficulty`, () => {
      const r = seeded(11);
      for (let i = 0; i < 600; i++) {
        const puzzle = makePuzzle({ type, difficulty: (i % 3) + 1, question: '', answers: [] } as Pick<MissionDef, 'type' | 'difficulty' | 'question' | 'answers'>, r)!;
        expect(solvers[type]!(puzzle.parts as Record<Role, string>, puzzle.shared)).toBe(puzzle.answers[0]);
      }
    });
  }
  it('specialist tasks: every answer follows from its own text', () => {
    const r = seeded(5);
    for (let i = 0; i < 300; i++) {
      const { parts, roleAnswers } = makePuzzle({ type: 'roles', difficulty: 1, question: '', answers: [] }, r)!;
      const nums = (text: string) => (text.match(/\d+/g) ?? []).map(Number);
      const g = nums(parts.gunner!);
      expect(String(g[0]! * g[1]!)).toBe(roleAnswers!.gunner);
      const signals = parts.scout!.split('?')[1]!.trim().split('  ');
      expect(String(signals.findIndex((s) => signals.filter((x) => x === s).length === 1) + 1)).toBe(roleAnswers!.scout);
      const m = nums(parts.medic!);
      expect(String((m[2]! - m[1]!) / m[0]!)).toBe(roleAnswers!.medic);
      const by = nums(parts.decoder!)[0]!;
      expect([...parts.decoder!.split(': ')[1]!].map((c) => String.fromCharCode(((c.charCodeAt(0) - 65 - by + 26) % 26) + 65)).join('')).toBe(roleAnswers!.decoder);
    }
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
    expect(errorCode(() => begin(a.scout, 'm-atrium-vault'))).toBe('no_presence');
    w.scan(a.scout, 's-atrium');
    expect(errorCode(() => begin(a.scout, 'm-atrium-vault'))).toBe('need_squad');
    expect(errorCode(() => begin(a.scout, 'm-cafe-cipher'))).toBe('not_here');
    w.scan(a.medic, 's-atrium');
    begin(a.scout, 'm-atrium-vault');
  });

  it('gives each role only its own clue', () => {
    const { w, a, all, begin } = live();
    all(a, 's-atrium');
    begin(a.scout, 'm-atrium-vault');
    for (const role of ROLES) {
      const m = w.view(a[role]).missions.find((x) => x.id === 'm-atrium-vault')!;
      expect(m.parts.map((p) => p.role)).toEqual([role]);
    }
  });

  it('pays once, resupplies the squad, and cannot be repeated', () => {
    const { w, a, all, begin, answer, submit } = live();
    all(a, 's-atrium');
    w.engine.player(a.medic).hp = 50;
    w.engine.player(a.gunner).ammo = 1;
    begin(a.scout, 'm-atrium-vault');
    const before = w.view(a.scout).squad.score;
    const right = answer(a, 'm-atrium-vault');
    expect(submit(a.gunner, 'm-atrium-vault', right).correct).toBe(true);
    expect(w.view(a.scout).squad.score).toBe(before + 100);
    expect(w.view(a.medic).me.hp).toBe(70);
    expect(w.view(a.gunner).me.ammo).toBe(8);
    expect(errorCode(() => submit(a.gunner, 'm-atrium-vault', right))).toBe('not_running');
    expect(errorCode(() => begin(a.scout, 'm-atrium-vault'))).toBe('already');
  });

  it('gives different squads different answers', () => {
    const { a, b, all, begin, answer } = live();
    all(a, 's-atrium'); all(b, 's-atrium');
    begin(a.scout, 'm-atrium-vault'); begin(b.scout, 'm-atrium-vault');
    expect(answer(a, 'm-atrium-vault')).not.toBe(answer(b, 'm-atrium-vault'));
  });

  it('slows down guessing', () => {
    const { w, a, all, begin, submit } = live();
    all(a, 's-atrium');
    begin(a.scout, 'm-atrium-vault');
    for (let i = 0; i < 5; i++) {
      expect(submit(a.gunner, 'm-atrium-vault', '0000').correct).toBe(false);
      expect(errorCode(() => submit(a.gunner, 'm-atrium-vault', '0000'))).toBe('locked');
      if (i < 4) w.pass(5_000);
    }
    w.pass(30_000);
    expect(errorCode(() => submit(a.gunner, 'm-atrium-vault', '0000'))).toBe('locked');
  });

  it('leaves encrypted messages to The Hacker, unless that player has been offline for a while', () => {
    const { w, a, all, begin, answer, submit } = live();
    all(a, 's-cafe');
    begin(a.scout, 'm-cafe-cipher');
    expect(errorCode(() => submit(a.gunner, 'm-cafe-cipher', 'X'))).toBe('wrong_role');
    w.engine.setOnline(a.decoder, false);
    w.pass(3.1 * MIN);
    const m = w.view(a.gunner).missions.find((x) => x.id === 'm-cafe-cipher')!;
    expect(m.canSubmit).toBe(true);
    expect(m.parts.map((x) => x.role)).toEqual(['gunner', 'decoder']);
    expect(submit(a.gunner, 'm-cafe-cipher', answer(a, 'm-cafe-cipher')).correct).toBe(true);
  });

  it('fails a timed mission at its deadline and offers a fresh one later', () => {
    const { w, a, all, begin, answer, submit } = live();
    all(a, 's-lobby');
    begin(a.scout, 'm-lobby-timed');
    const old = answer(a, 'm-lobby-timed');
    w.pass(91_000);
    expect(errorCode(() => submit(a.gunner, 'm-lobby-timed', old))).toBe('not_running');
    expect(errorCode(() => begin(a.scout, 'm-lobby-timed'))).toBe('retry_later');
    w.pass(2 * MIN);
    begin(a.scout, 'm-lobby-timed');
  });

  it('needs every specialist to finish their own task', () => {
    const { w, a, all, begin } = live();
    all(a, 's-atrium');
    begin(a.scout, 'm-atrium-roles');
    const { roleAnswers } = w.engine.state.squads[a.id]!.missions['m-atrium-roles']!.puzzle!;
    const go = (role: Role) => w.do<Note>(a[role], { type: 'mission.submit', missionId: 'm-atrium-roles', answer: roleAnswers![role] });
    go('gunner');
    expect(errorCode(() => go('gunner'))).toBe('done');
    go('scout'); go('decoder');
    const before = w.view(a.scout).squad.score;
    go('medic');
    expect(w.view(a.scout).squad.score).toBe(before + 120);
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

  it('accepts any listed answer to a Game Master question', () => {
    const { w, a, begin, submit } = live();
    w.scan(a.scout, 's-library');
    begin(a.scout, 'm-library-question');
    expect(submit(a.scout, 'm-library-question', 'mars').correct).toBe(true);
  });
});

describe('items', () => {
  it('spends one item for one effect, and only when it would help', () => {
    const { w, a, all, begin, answer } = live();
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
    begin(a.scout, 'm-cafe-cipher');
    expect(use(a.decoder, 'cipherkey').note).toContain(`_ ${answer(a, 'm-cafe-cipher')[1]} _`);
    expect(squad.items).toEqual({ medkit: 0, shield: 1, ammo: 0, pulse: 1, cipherkey: 0 });
  });
});
