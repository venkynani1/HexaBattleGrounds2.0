/*
 * The boards behind the challenges, and the rules both sides need. The server uses them to make and check a puzzle.
 * The phone uses the same functions to draw what the player is doing, so the two can never disagree.
 */

export type Board =
  /** Mirrors bend a beam across a square floor. `entries` are the ports where the beams come in. */
  | { kind: 'laser'; size: number; entries: number[] }
  /** Tiles hold a mask of open sides: 1 up, 2 right, 4 down, 8 left. */
  | { kind: 'circuit'; size: number; tiles: number[]; source: number }
  /** `on` lists the lamps that are still lit. */
  | { kind: 'lights'; size: number; on: number[] }
  | { kind: 'breaker'; slots: number; digits: number; tries: number }
  | { kind: 'echo'; beats: number; stepMs: number }
  | { kind: 'cameras'; size: number; from: number; to: number }
  | { kind: 'lineup'; agents: string[] }
  | { kind: 'display'; digits: number };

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

/* ---------- Power grid ---------- */

export const turnTile = (mask: number, turns: number): number => {
  const t = turns % 4;
  return ((mask << t) | (mask >> (4 - t))) & 15;
};

/** Every tile that has current, starting at the source. */
export function powered(size: number, tiles: number[], source: number): Set<number> {
  const live = new Set([source]);
  const queue = [source];
  for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
    const x = cell % size;
    const y = Math.floor(cell / size);
    STEP.forEach(([dx, dy], d) => {
      const nx = x + dx;
      const ny = y + dy;
      if (!(tiles[cell]! & (1 << d)) || nx < 0 || ny < 0 || nx >= size || ny >= size) return;
      const next = ny * size + nx;
      if (live.has(next) || !(tiles[next]! & (1 << ((d + 2) % 4)))) return;
      live.add(next);
      queue.push(next);
    });
  }
  return live;
}

/* ---------- Blackout ---------- */

/** A switch flips its own lamp and the ones above, below, left and right of it. */
export function pressLamp(size: number, on: ReadonlySet<number>, cell: number): Set<number> {
  const next = new Set(on);
  const x = cell % size;
  const y = Math.floor(cell / size);
  for (const [dx, dy] of [[0, 0], ...STEP]) {
    const nx = x + dx!;
    const ny = y + dy!;
    if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
    const c = ny * size + nx;
    if (!next.delete(c)) next.add(c);
  }
  return next;
}
export const lampsToText = (cells: number[]): string => cells.map((c) => c.toString(36)).join('');

/* ---------- Camera run ---------- */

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

/* ---------- Broken display ---------- */

/** Segments a to g for each digit: top, upper right, lower right, bottom, lower left, upper left, middle. */
export const DIGIT_SEGMENTS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'].map((s) => [...s].map((c) => c.charCodeAt(0) - 97).sort((a, b) => a - b));

/** The digit a set of lit segments shows, or null when it is not a digit yet. */
export function readDigit(lit: ReadonlySet<number>): number | null {
  const at = DIGIT_SEGMENTS.findIndex((s) => s.length === lit.size && s.every((x) => lit.has(x)));
  return at < 0 ? null : at;
}

/* ---------- Code breaker ---------- */

/** `exact` counts right digits in the right place, `near` counts right digits in the wrong place. */
export function rate(code: string, guess: string): { exact: number; near: number } {
  const exact = [...guess].filter((c, i) => code[i] === c).length;
  const count = (text: string, c: string) => text.split(c).length - 1;
  const shared = [...new Set(guess)].reduce((sum, c) => sum + Math.min(count(code, c), count(guess, c)), 0);
  return { exact, near: shared - exact };
}
