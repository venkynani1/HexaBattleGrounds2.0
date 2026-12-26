/*
 * The boards behind the challenges, and the rules both sides need. The server uses them to make and check a puzzle.
 * The phone uses the same functions to draw what the player is doing, so the two can never disagree.
 */

export type Board =
  /** Mirrors bend a beam across a square floor. `entries` are the ports where the beams come in. */
  | { kind: 'laser'; size: number; entries: number[] }
  | { kind: 'breaker'; slots: number; digits: number; tries: number }
  /** `cages` gives the cage that each square belongs to. */
  | { kind: 'cages'; size: number; cages: number[] }
  | { kind: 'mines'; size: number; mines: number }
  | { kind: 'blueprint'; size: number }
  /** `areas` gives the area that each square belongs to. */
  | { kind: 'guards'; size: number; areas: number[] }
  | { kind: 'rotor'; text: string }
  /** Signals are numbered: the switches first, then the gates in order. Each gate reads two earlier signals. */
  | { kind: 'gates'; switches: number; gates: [number, number][]; rows: number[]; lamps: number[] }
  | { kind: 'liars'; suspects: string[]; liars: number | null }
  | { kind: 'getaway'; size: number; from: number; to: number; budget: number };

/** Every board there is. A match saved before one of them was retired drops the puzzles that nobody can play now. */
export const BOARD_KINDS: ReadonlySet<string> = new Set<Board['kind']>(['laser', 'breaker', 'cages', 'mines', 'blueprint', 'guards', 'rotor', 'gates', 'liars', 'getaway']);

export interface Try { code: string; exact: number; near: number }

/** "B3": column letter, row number. The way players name a square to each other. */
export const cellName = (cell: number, size: number): string => `${String.fromCharCode(65 + (cell % size))}${Math.floor(cell / size) + 1}`;

/* ---------- Laser vault ---------- */

export type Mirror = 0 | 1; // 0 is /, 1 is \
export type Mirrors = ReadonlyMap<number, Mirror>;

/** Mirrors travel as one number each: cell times two, plus the direction. */
export const readMirrors = (data: number[]): Map<number, Mirror> => new Map(data.map((d) => [d >> 1, (d & 1) as Mirror]));

/** Ports are lettered clockwise by side: top, right, bottom, left, each from the top or the left. */
export const portName = (port: number): string => String.fromCharCode(65 + port);

const STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const; // up, right, down, left

export function portCell(port: number, size: number): { x: number; y: number; dir: number } {
  const i = port % size;
  switch (Math.floor(port / size)) {
    case 0: return { x: i, y: 0, dir: 2 };
    case 1: return { x: size - 1, y: i, dir: 3 };
    case 2: return { x: i, y: size - 1, dir: 0 };
    default: return { x: 0, y: i, dir: 1 };
  }
}

/** Follows one beam. Paths through mirrors can be walked backwards, so a beam always leaves again. */
export function trace(size: number, mirrors: Mirrors, port: number): { cells: number[]; exit: number } {
  let { x, y, dir } = portCell(port, size);
  const cells: number[] = [];
  while (x >= 0 && y >= 0 && x < size && y < size) {
    const cell = y * size + x;
    cells.push(cell);
    const mirror = mirrors.get(cell);
    if (mirror === 0) dir = [1, 0, 3, 2][dir]!;
    else if (mirror === 1) dir = [3, 2, 1, 0][dir]!;
    x += STEP[dir]![0];
    y += STEP[dir]![1];
  }
  const exit = y < 0 ? x : x >= size ? size + y : y >= size ? 2 * size + x : 3 * size + y;
  return { cells, exit };
}

/* ---------- Getaway route ---------- */

export const MOVES = 'URDL';
/** Where a route ends up, square by square. Null when it leaves the floor or the text is not a route. */
export function walk(size: number, from: number, route: string): number[] | null {
  let x = from % size;
  let y = Math.floor(from / size);
  const cells = [from];
  for (const c of route) {
    const step = STEP[MOVES.indexOf(c)];
    if (!step) return null;
    x += step[0];
    y += step[1];
    if (x < 0 || y < 0 || x >= size || y >= size) return null;
    cells.push(y * size + x);
  }
  return cells;
}

/** Costs travel as one number each: square times ten, plus the cost. The start is free. */
export const routeCost = (cells: number[], costs: ReadonlyMap<number, number>): number => cells.slice(1).reduce((n, c) => n + (costs.get(c) ?? 0), 0);
export const readPairs = (data: number[]): Map<number, number> => new Map(data.map((d) => [Math.floor(d / 10), d % 10]));

/* ---------- Vault sums ---------- */

/** The last one means that the note is torn: the total is known, the operation is not. */
export const OPERATIONS = ['+', '×', '−', '÷', '?'] as const;
export interface CageRule { cage: number; op: number; total: number }
export const packCage = (c: CageRule): number => c.cage * 10_000 + c.op * 1_000 + c.total;
export const readCage = (d: number): CageRule => ({ cage: Math.floor(d / 10_000), op: Math.floor(d / 1_000) % 10, total: d % 1_000 });

export function cageHolds(values: number[], op: number, total: number): boolean {
  switch (op) {
    case 0: return values.reduce((a, b) => a + b, 0) === total;
    case 1: return values.reduce((a, b) => a * b, 1) === total;
    case 2: return values.length === 2 && Math.abs(values[0]! - values[1]!) === total;
    case 3: return values.length === 2 && Math.max(...values) === total * Math.min(...values);
    default: return [0, 1, 2, 3].some((o) => cageHolds(values, o, total));
  }
}

/** Squares around one square, corners included. */
export function around(size: number, cell: number): number[] {
  const x = cell % size;
  const y = Math.floor(cell / size);
  return [-1, 0, 1].flatMap((dy) => [-1, 0, 1].flatMap((dx) => {
    const nx = x + dx;
    const ny = y + dy;
    return (dx || dy) && nx >= 0 && ny >= 0 && nx < size && ny < size ? [ny * size + nx] : [];
  }));
}

/* ---------- Blueprint ---------- */

/** The lengths of the blocks in a line, as digits: "2 1" is 21. An empty line is 0. Lines are the rows, then the columns. */
export const blocks = (line: boolean[]): string => line.map((x) => (x ? '#' : ' ')).join('').split(' ').filter(Boolean).map((b) => b.length).join('') || '0';
export const packLine = (line: number, text: string): number => line * 10_000 + Number(text);
export const readLines = (data: number[]): Map<number, string> => new Map(data.map((d) => [Math.floor(d / 10_000), String(d % 10_000)]));
export const lineName = (line: number, size: number): string => (line < size ? `Row ${line + 1}` : `Column ${String.fromCharCode(65 + line - size)}`);
export const lineCells = (line: number, size: number): number[] => Array.from({ length: size }, (_, i) => (line < size ? line * size + i : i * size + line - size));

/* ---------- Cipher machine ---------- */

const A = 65;
const turn = (c: string, by: number): string => String.fromCharCode(A + ((((c.charCodeAt(0) - A + by) % 26) + 26) % 26));
export interface RotorStep { kind: number; a: number; b: number }
/** What each step tells the person decoding to do, in words, and how to do it. */
export const ROTOR_STEPS: { say: (a: number, b: number) => string; run: (text: string, a: number, b: number) => string }[] = [
  { say: () => 'Write the whole message backwards.', run: (t) => [...t].reverse().join('') },
  { say: () => 'Swap the letters in each pair: 1 with 2, 3 with 4, and so on. A last letter without a partner stays.', run: (t) => t.replace(/(.)(.)/g, '$2$1') },
  { say: () => 'Mirror the alphabet: A becomes Z, B becomes Y, C becomes X, and so on.', run: (t) => [...t].map((c) => String.fromCharCode(2 * A + 25 - c.charCodeAt(0))).join('') },
  { say: (a) => `Move every letter ${a} back in the alphabet.`, run: (t, a) => [...t].map((c) => turn(c, -a)).join('') },
  { say: (a, b) => `Move letters 1, 3, 5, 7 and 9 back by ${a}. Move letters 2, 4, 6 and 8 forward by ${b}.`, run: (t, a, b) => [...t].map((c, i) => turn(c, i % 2 ? b : -a)).join('') },
  { say: (a) => `Move letter 1 back by ${a}, letter 2 back by ${2 * a}, letter 3 back by ${3 * a}, and so on: ${a} more each time.`, run: (t, a) => [...t].map((c, i) => turn(c, -a * (i + 1))).join('') },
  { say: (a) => `Take the first ${a} letters and put them at the end.`, run: (t, a) => t.slice(a) + t.slice(0, a) },
];
export const runStep = (text: string, s: RotorStep): string => ROTOR_STEPS[s.kind]!.run(text, s.a, s.b);

/* ---------- Logic gates ---------- */

export const GATES = ['AND', 'OR', 'XOR', 'NAND', 'NOR'] as const;
export const GATE_RULES = ['both are on', 'at least one is on', 'exactly one is on', 'they are not both on', 'both are off'] as const;
const gateOut = (type: number, a: boolean, b: boolean): boolean => [a && b, a || b, a !== b, !(a && b), !(a || b)][type]!;

/** The state of every signal. A gate of unknown type, or one that reads such a gate, is null. */
export function signals(board: Extract<Board, { kind: 'gates' }>, types: ReadonlyMap<number, number>, on: readonly boolean[]): (boolean | null)[] {
  const all: (boolean | null)[] = Array.from({ length: board.switches }, (_, i) => on[i] ?? false);
  board.gates.forEach(([a, b], i) => {
    const type = types.get(i);
    const x = all[a]!;
    const y = all[b]!;
    all.push(type === undefined || all[a] === null || all[b] === null ? null : gateOut(type, x, y));
  });
  return all;
}

/* ---------- Code breaker ---------- */

/** `exact` counts right digits in the right place, `near` counts right digits in the wrong place. */
export function rate(code: string, guess: string): { exact: number; near: number } {
  const exact = [...guess].filter((c, i) => code[i] === c).length;
  const count = (text: string, c: string) => text.split(c).length - 1;
  const shared = [...new Set(guess)].reduce((sum, c) => sum + Math.min(count(code, c), count(guess, c)), 0);
  return { exact, near: shared - exact };
}
