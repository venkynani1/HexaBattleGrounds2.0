import { lampsToText, MOVES, portName, powered, pressLamp, rate, readDigit, readMirrors, trace, turnTile, walk } from '../src/shared/boards.ts';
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
    case 'circuit': return grid(board.size, board.tiles, board.source);
    case 'lights': return lamps(board.size, board.on);
    case 'breaker': return code(board, part, first.tries ?? []);
    case 'echo': {
      const row = Array<number>(board.beats).fill(0);
      ROLES.forEach((r, i) => part.get(r)?.intel.forEach((at) => { row[at] = i + 1; }));
      return row.join('');
    }
    case 'cameras': {
      const routes = new Map([[board.from, '']]);
      for (const cell of routes.keys()) {
        for (const m of MOVES) {
          const next = walk(board.size, cell, m)?.[1];
          if (next !== undefined && !intel.includes(next) && !routes.has(next)) routes.set(next, routes.get(cell)! + m);
        }
      }
      return routes.get(board.to) ?? null;
    }
    case 'lineup': return lineup(board.agents, ROLES.flatMap((r) => part.get(r)?.text.split('\n') ?? []));
    case 'display': {
      const digits = Array.from({ length: board.digits }, (_, i) => readDigit(new Set(Array.from({ length: 7 }, (__, s) => s).filter((s) => intel.filter((x) => x === i * 7 + s).length % 2 === 1))));
      return digits.includes(null) ? null : digits.join('');
    }
  }
}

function grid(size: number, tiles: number[], source: number): string | null {
  const turns: number[] = [];
  const set: number[] = [];
  const go = (i: number): boolean => {
    if (i === tiles.length) return powered(size, set, source).size === tiles.length;
    const x = i % size;
    for (let t = 0; t < 4; t++) {
      const m = turnTile(tiles[i]!, t);
      if (turns.length > i) { turns.length = i; set.length = i; }
      if (Boolean(m & 8) !== (x > 0 && Boolean(set[i - 1]! & 2))) continue;
      if (Boolean(m & 1) !== (i >= size && Boolean(set[i - size]! & 4))) continue;
      if ((x === size - 1 && m & 2) || (i >= size * (size - 1) && m & 4)) continue;
      turns.push(t);
      set.push(m);
      if (go(i + 1)) return true;
    }
    return false;
  };
  return go(0) ? turns.join('') : null;
}

/** Tries every first row, then lets each row put out the one above it. */
function lamps(size: number, start: number[]): string | null {
  for (let row = 0; row < 2 ** size; row++) {
    let on: Set<number> = new Set(start);
    const pressed: number[] = [];
    for (let c = 0; c < size ** 2; c++) {
      if (c < size ? !(row & (1 << c)) : !on.has(c - size)) continue;
      pressed.push(c);
      on = pressLamp(size, on, c);
    }
    if (on.size === 0) return lampsToText(pressed);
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

function lineup(agents: string[], clues: string[]): string | null {
  const holds = (order: string[], clue: string): boolean => {
    const [a, b] = agents.filter((n) => new RegExp(`\\b${n}\\b`).test(clue)).sort((x, y) => clue.indexOf(x) - clue.indexOf(y)).map((n) => order.indexOf(n)) as [number, number];
    if (clue.includes('not at either end')) return a > 0 && a < agents.length - 1;
    if (clue.includes('one of the ends')) return a === 0 || a === agents.length - 1;
    if (clue.includes('place 1, 3 or 5')) return a % 2 === 0;
    if (clue.includes('directly to the left')) return a + 1 === b;
    if (clue.includes('somewhere to the left')) return a < b;
    if (clue.includes('not next to')) return Math.abs(a - b) !== 1;
    if (clue.includes('next to each other')) return Math.abs(a - b) === 1;
    if (clue.includes('two people stand between')) return Math.abs(a - b) === 3;
    throw new Error(`Unknown clue: ${clue}`);
  };
  const found: string[] = [];
  const go = (order: string[]): void => {
    if (order.length === agents.length) { if (clues.every((c) => holds(order, c))) found.push(order.map((n) => n[0]).join('')); return; }
    for (const a of agents) if (!order.includes(a)) go([...order, a]);
  };
  go([]);
  return found.length === 1 ? found[0]! : null;
}
