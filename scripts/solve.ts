import { portName, rate, readCage, readLines, readMirrors, readPairs, ROTOR_STEPS, runStep, signals, trace } from '../src/shared/boards.ts';
import { cheapest, CLAIMS } from '../src/server/engine/puzzles.ts';
import { solveBlueprint, solveCages, solveGuards, solveMines } from '../src/server/engine/solvers.ts';
import type { Try } from '../src/shared/boards.ts';
import { ROLES } from '../src/shared/constants.ts';
import type { Role } from '../src/shared/constants.ts';
import type { PuzzleView } from '../src/shared/protocol.ts';

/*
 * Solves a challenge from nothing but what the four phones show, the way a squad would by talking. The simulated
 * players use it, and the tests use it to prove that every generated challenge can be solved.
 */

type Seen = PuzzleView & { tries?: Try[] };

export function solve(phones: (Seen | null | undefined)[]): string | null {
  const views = phones.filter((v) => v != null);
  const first = views[0];
  if (!first?.board) return null;
  const part = new Map(views.flatMap((v) => v.parts.map((p) => [p.role, p] as const)));
  const { board } = first;
  const intel = ROLES.flatMap((r) => part.get(r)?.intel ?? []);
  switch (board.kind) {
    case 'laser': return board.entries.map((p) => portName(trace(board.size, readMirrors(intel), p).exit)).join('');
    case 'breaker': return code(board, part, first.tries ?? []);
    case 'cages': return solveCages(board.size, board.cages, intel.map(readCage), 1)[0]?.join('') ?? null;
    case 'mines': {
      const found = solveMines(board.size, board.mines, readPairs(intel), 1)[0];
      return found ? bits(board.size ** 2, (i) => found.includes(i)) : null;
    }
    case 'blueprint': {
      const lines = readLines(intel);
      const found = solveBlueprint(board.size, Array.from({ length: board.size * 2 }, (_, i) => lines.get(i) ?? '?'), 1)[0];
      return found ? bits(found.length, (i) => found[i]!) : null;
    }
    case 'guards': return solveGuards(board.size, board.areas, new Set(intel), 1)[0]?.map((x) => x + 1).join('') ?? null;
    case 'rotor': {
      const steps = [...part.values()].map((p) => p.text).sort();
      let { text } = board;
      for (const say of steps) {
        const numbers = [...say.replace(/^Step \d: /, '').matchAll(/\d+/g)].map((m) => Number(m[0]));
        const kind = ROTOR_STEPS.findIndex((_, k) => say.includes(ROTOR_STEPS[k]!.say(numbers[0]!, k === 4 ? numbers.at(-1)! : 0)) || (k === 4 && say.includes(ROTOR_STEPS[4]!.say(numbers[5]!, numbers.at(-1)!))) || (k === 5 && say.includes(ROTOR_STEPS[5]!.say(numbers[1]!, 0))));
        const [a, b] = kind === 4 ? [numbers[5]!, numbers.at(-1)!] : kind === 5 ? [numbers[1]!, 0] : [numbers[0] ?? 0, 0];
        text = runStep(text, { kind, a, b });
      }
      return text;
    }
    case 'gates': {
      const types = readPairs(intel);
      for (let n = 0; n < 2 ** board.switches; n++) {
        const all = signals(board, types, Array.from({ length: board.switches }, (_, i) => Boolean(n & (1 << i))));
        if (board.lamps.every((l) => all[l])) return bits(board.switches, (i) => Boolean(n & (1 << i)));
      }
      return null;
    }
    case 'liars': return liars(board.suspects, board.liars, ROLES.flatMap((r) => part.get(r)?.text.split('\n') ?? []));
    case 'getaway': return cheapest(board.size, board.from, board.to, readPairs(intel)).route;
  }
}

const bits = (n: number, on: (i: number) => boolean): string => Array.from({ length: n }, (_, i) => Number(on(i))).join('');

function liars(names: string[], count: number | null, statements: string[]): string | null {
  const claims = statements.map((s) => {
    const [, who, what] = /^(\S+) says: “(.*)”$/.exec(s)!;
    const [a, b] = names.filter((n) => new RegExp(`\\b${n}\\b`).test(what!)).sort((x, y) => what!.indexOf(x) - what!.indexOf(y));
    return { who: names.indexOf(who!), a: names.indexOf(a!), b: names.indexOf(b ?? ''), claim: CLAIMS.find((c) => c.say(a!, b ?? '') === what)! };
  });
  for (let n = 0; n < 2 ** names.length; n++) {
    const lies = (i: number): boolean => Boolean(n & (1 << i));
    if ((count === null || names.filter((_, i) => lies(i)).length === count) && claims.every((c) => c.claim.holds(lies(c.a), lies(c.b)) !== lies(c.who))) return bits(names.length, lies);
  }
  return null;
}

function code({ slots, digits }: { slots: number; digits: number }, part: Map<Role, { text: string }>, tries: Try[]): string | null {
  const absent = /^(\d) is not/.exec(part.get('gunner')?.text ?? '')?.[1];
  const sum = /number (\d) and (\d) add up to (\d+)/.exec(part.get('scout')?.text ?? '')?.slice(1).map(Number);
  const text = part.get('medic')?.text ?? '';
  const kinds = text.startsWith('No digit') ? slots : Number(/only (\d)/.exec(text)?.[1] ?? 0);
  const go = (guess: string): string | null => {
    if (guess.length < slots) {
      for (let d = 1; d <= digits; d++) { const found = go(guess + String(d)); if (found) return found; }
      return null;
    }
    if (absent && guess.includes(absent)) return null;
    if (sum && Number(guess[sum[0]! - 1]) + Number(guess[sum[1]! - 1]) !== sum[2]) return null;
    if (kinds && new Set(guess).size !== kinds) return null;
    return tries.every((t) => { const r = rate(guess, t.code); return r.exact === t.exact && r.near === t.near; }) ? guess : null;
  };
  return go('');
}
