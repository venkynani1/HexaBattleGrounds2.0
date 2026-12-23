import { around, blocks, cageHolds, lineCells } from '../../shared/boards.ts';
import type { CageRule } from '../../shared/boards.ts';

/*
 * Finds the solutions of a board, up to a limit. The generators use these to throw away every board that has more
 * than one, so a squad that reasons well never has to guess.
 */

/** Gives up on boards that take too long. A generator then draws another one. */
const MAX_STEPS = 60_000;
export class TooHard extends Error {}

/** Every row and column holds each number once, and every cage makes its total. */
export function solveCages(size: number, cages: number[], rules: CageRule[], limit = 2): number[][] {
  const groups = rules.map((rule) => {
    const cells = cages.flatMap((c, i) => (c === rule.cage ? [i] : []));
    const fits: number[][] = [];
    const fill = (values: number[]): void => {
      if (values.length === cells.length) { if (cageHolds(values, rule.op, rule.total)) fits.push(values); return; }
      const cell = cells[values.length]!;
      for (let v = 1; v <= size; v++) {
        const clash = values.some((x, i) => x === v && (cells[i]! % size === cell % size || Math.floor(cells[i]! / size) === Math.floor(cell / size)));
        if (!clash) fill([...values, v]);
      }
    };
    fill([]);
    return { cells, fits };
  }).sort((a, b) => a.fits.length - b.fits.length);
  const rows = Array<number>(size).fill(0);
  const columns = Array<number>(size).fill(0);
  const grid = Array<number>(size * size).fill(0);
  const found: number[][] = [];
  let steps = 0;
  const go = (n: number): void => {
    if (found.length >= limit) return;
    if (n === groups.length) { found.push([...grid]); return; }
    const { cells, fits } = groups[n]!;
    for (const values of fits) {
      if ((steps += 1) > MAX_STEPS) throw new TooHard();
      if (values.some((v, i) => (rows[Math.floor(cells[i]! / size)]! | columns[cells[i]! % size]!) & (1 << v))) continue;
      const mark = (): void => values.forEach((v, i) => { rows[Math.floor(cells[i]! / size)]! ^= 1 << v; columns[cells[i]! % size]! ^= 1 << v; grid[cells[i]!] = v; });
      mark();
      go(n + 1);
      mark();
    }
  };
  go(0);
  return found;
}

/** `numbers` gives, for some safe squares, how many mines touch them. */
export function solveMines(size: number, mines: number, numbers: ReadonlyMap<number, number>, limit = 2): number[][] {
  // Squares next to the same number are decided together, so that a contradiction shows early.
  const order: number[] = [];
  const queue = [...numbers.keys()];
  const seen = new Set<number>();
  const start = (n: number): void => {
    if (seen.has(n)) return;
    seen.add(n);
    for (const c of around(size, n)) if (!numbers.has(c) && !order.includes(c)) { order.push(c); for (const m of around(size, c)) if (numbers.has(m)) start(m); }
  };
  queue.forEach(start);
  for (let c = 0; c < size * size; c++) if (!numbers.has(c) && !order.includes(c)) order.push(c);
  const missing = new Map(numbers);
  const open = new Map([...numbers.keys()].map((n) => [n, around(size, n).filter((c) => !numbers.has(c)).length]));
  const near = new Map(order.map((c) => [c, around(size, c).filter((n) => numbers.has(n))]));
  const set: number[] = [];
  const found: number[][] = [];
  let steps = 0;
  const go = (i: number): void => {
    if (found.length >= limit || set.length > mines || set.length + order.length - i < mines) return;
    if ((steps += 1) > MAX_STEPS) throw new TooHard();
    if (i === order.length) { found.push(set.toSorted((a, b) => a - b)); return; }
    const c = order[i]!;
    const close = near.get(c)!;
    for (const mine of [1, 0]) {
      for (const n of close) { missing.set(n, missing.get(n)! - mine); open.set(n, open.get(n)! - 1); }
      if (mine) set.push(c);
      if (close.every((n) => missing.get(n)! >= 0 && missing.get(n)! <= open.get(n)!)) go(i + 1);
      if (mine) set.pop();
      for (const n of close) { missing.set(n, missing.get(n)! + mine); open.set(n, open.get(n)! + 1); }
    }
  };
  go(0);
  return found;
}

/** `lines` holds the block lengths of every row, then every column. */
export function solveBlueprint(size: number, lines: readonly string[], limit = 2): boolean[][] {
  const every = Array.from({ length: 2 ** size }, (_, bits) => Array.from({ length: size }, (__, i) => Boolean(bits & (1 << i))));
  const options = lines.map((text) => every.filter((line) => blocks(line) === text));
  const grid: boolean[] = [];
  const found: boolean[][] = [];
  const go = (row: number, columns: boolean[][][]): void => {
    if (found.length >= limit) return;
    if (row === size) { found.push([...grid]); return; }
    for (const line of options[row]!) {
      const left = columns.map((c, x) => c.filter((o) => o[row] === line[x]));
      if (left.some((c) => c.length === 0)) continue;
      grid.push(...line);
      go(row + 1, left);
      grid.length -= size;
    }
  };
  go(0, options.slice(size));
  return found;
}
export const linesOf = (size: number, filled: readonly boolean[]): string[] =>
  Array.from({ length: size * 2 }, (_, line) => blocks(lineCells(line, size).map((c) => filled[c]!)));

/** One guard in every row, column and area, none of them touching. A solution lists each row's column. */
export function solveGuards(size: number, areas: readonly number[], empty: ReadonlySet<number>, limit = 2): number[][] {
  const found: number[][] = [];
  const go = (at: number[], areasUsed: number): void => {
    if (found.length >= limit) return;
    const y = at.length;
    if (y === size) { found.push(at); return; }
    for (let x = 0; x < size; x++) {
      const cell = y * size + x;
      if (at.includes(x) || (y > 0 && Math.abs(at[y - 1]! - x) < 2) || areasUsed & (1 << areas[cell]!) || empty.has(cell)) continue;
      go([...at, x], areasUsed | (1 << areas[cell]!));
    }
  };
  go([], 0);
  return found;
}
