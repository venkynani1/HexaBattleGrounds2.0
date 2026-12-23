import type { MissionDef } from '../../shared/campus.ts';
import { cellName, DIGIT_SEGMENTS, lampsToText, MOVES, portName, powered, pressLamp, trace, turnTile, walk } from '../../shared/boards.ts';
import type { Mirror } from '../../shared/boards.ts';
import { ROLES, ROLE_INFO } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import { between, pick, shuffle } from './ids.ts';
import type { Random } from './ids.ts';
import type { Puzzle } from './state.ts';

/* Every challenge is generated, so no two squads get the same one, and every one of them is checked to be solvable. */

const WORDS = [
  'ANCHOR', 'BEACON', 'BRIDGE', 'CANDLE', 'CARBON', 'COBALT', 'COPPER', 'DAGGER', 'EMBER', 'FALCON', 'FILTER', 'HARBOR', 'INDIGO', 'LEDGER', 'MAGNET',
  'MARBLE', 'NEBULA', 'ORBIT', 'ORCHID', 'PARCEL', 'PRISM', 'QUARTZ', 'RADAR', 'RAVEN', 'SHADOW', 'SIGNAL', 'SILVER', 'SUMMIT', 'TUNNEL', 'VELVET', 'VORTEX', 'ZENITH',
] as const;
/** Every codename starts with its own letter, because the letters are the answer. */
const AGENTS = ['ARROW', 'BLAZE', 'COMET', 'DRIFT', 'ECHO', 'FROST', 'GHOST', 'HAVOC', 'JINX', 'KODA', 'LYNX', 'MANTA', 'NOVA', 'ONYX', 'PIXEL', 'RAVEN', 'SABLE', 'TALON', 'VIPER', 'WREN', 'ZEPHYR'] as const;

export const normalise = (text: string): string => text.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

export const matches = (answers: string[], given: string): boolean => {
  const g = normalise(given);
  return g.length > 0 && answers.some((a) => normalise(a) === g);
};

/** Some boards have more than one solution, so they are checked by playing the answer, not by comparing it. */
export function solves(p: Puzzle, given: string): boolean {
  const { board } = p;
  switch (board?.kind) {
    case 'circuit': {
      const turns = [...given].map(Number);
      if (turns.length !== board.tiles.length || turns.some((t) => !(t >= 0 && t < 4))) return false;
      return powered(board.size, board.tiles.map((m, i) => turnTile(m, turns[i]!)), board.source).size === board.tiles.length;
    }
    case 'lights': {
      let on: Set<number> = new Set(board.on);
      for (const c of given.toLowerCase()) {
        const cell = parseInt(c, 36);
        if (!(cell < board.size ** 2)) return false;
        on = pressLamp(board.size, on, cell);
      }
      return on.size === 0;
    }
    case 'cameras': {
      const watched = new Set(Object.values(p.intel ?? {}).flat());
      const cells = walk(board.size, board.from, given.toUpperCase());
      return cells?.at(-1) === board.to && !cells.some((c) => watched.has(c));
    }
    default: return matches(p.answers, given);
  }
}

/** Deals items to the four roles in turn, starting with a random one, so everyone holds something. */
function deal<T>(r: Random, items: T[]): Record<Role, T[]> {
  const order = shuffle(r, ROLES);
  const hands = Object.fromEntries(ROLES.map((role) => [role, [] as T[]])) as Record<Role, T[]>;
  items.forEach((item, i) => hands[order[i % 4]!].push(item));
  return hands;
}
const everyone = (text: string): Record<Role, string> => Object.fromEntries(ROLES.map((role) => [role, text])) as Record<Role, string>;
const level = <T>(difficulty: number, values: [T, T, T]): T => values[Math.max(0, Math.min(2, difficulty - 1))]!;

function laser(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [5, 6, 6]);
  const beams = level(difficulty, [2, 3, 3]);
  const count = level(difficulty, [9, 13, 17]);
  const bends = level(difficulty, [2, 2, 3]);
  for (;;) {
    const mirrors = new Map(shuffle(r, [...Array(size ** 2).keys()]).slice(0, count).map((c) => [c, (r() < 0.5 ? 0 : 1) as Mirror]));
    const entries = shuffle(r, [...Array(size * 4).keys()]).slice(0, beams);
    const paths = entries.map((p) => trace(size, mirrors, p));
    const exits = paths.map((p) => p.exit);
    if (new Set([...exits, ...entries]).size !== beams * 2) continue;
    if (paths.some((p) => p.cells.filter((c) => mirrors.has(c)).length < bends)) continue;
    const used = new Set(paths.flatMap((p) => p.cells).filter((c) => mirrors.has(c)));
    if (used.size < 4) continue;
    // The mirrors that matter are dealt first, so nobody holds only decoys.
    const order = [...used, ...[...mirrors.keys()].filter((c) => !used.has(c))];
    return {
      shared: `Each of you can see some of the mirrors. Share them, then follow ${beams === 2 ? 'both' : 'all three'} beams to where they leave the floor.`,
      parts: everyone('Your mirrors. Call out the square and which way each one leans.'),
      intel: deal(r, order.map((c) => c * 2 + mirrors.get(c)!)),
      board: { kind: 'laser', size, entries },
      answers: [exits.map(portName).join('')],
      hints: exits.map((e, i) => `Beam ${i + 1} leaves at ${portName(e)}.`),
      submitRole: null,
    };
  }
}

function circuit(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [5, 6, 7]);
  const source = Math.floor(size / 2) * size + Math.floor(size / 2);
  const solved: number[] = Array(size ** 2).fill(0);
  const inside = new Set([source]);
  while (inside.size < solved.length) {
    const from = pick(r, [...inside]);
    const d = between(r, 0, 3);
    const to = walk(size, from, MOVES[d]!)?.[1];
    if (to === undefined || inside.has(to) || (solved[from]!.toString(2).match(/1/g)?.length ?? 0) > 2) continue;
    solved[from]! |= 1 << d;
    solved[to]! |= 1 << ((d + 2) % 4);
    inside.add(to);
  }
  const turned = solved.map(() => between(r, 0, 3));
  const tiles = solved.map((m, i) => turnTile(m, turned[i]!));
  const back = turned.map((t) => (4 - t) % 4);
  const wrong = shuffle(r, back.flatMap((t, i) => (turnTile(tiles[i]!, 0) !== solved[i] ? [{ t, i }] : [])));
  if (wrong.length < size * 2) return circuit(r, difficulty);
  return {
    shared: 'Tap a tile to turn it. Every tile must have power, with no part left dark. The first of you to finish wins it for the squad.',
    parts: {},
    board: { kind: 'circuit', size, tiles, source },
    answers: [back.join('')],
    hints: [0, 1].map((n) => { const w = wrong[n]!; return `From the start, tile ${cellName(w.i, size)} needs ${w.t} ${w.t === 1 ? 'tap' : 'taps'}.`; }),
    submitRole: null,
  };
}

function lights(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [4, 5, 5]);
  const count = level(difficulty, [6, 8, 11]);
  for (;;) {
    const presses = shuffle(r, [...Array(size ** 2).keys()]).slice(0, count);
    let on = new Set<number>();
    for (const c of presses) on = pressLamp(size, on, c);
    if (on.size < size + 1) continue;
    const names = (cells: number[]) => cells.map((c) => cellName(c, size)).join(' and ');
    return {
      shared: 'A switch flips its own lamp and its neighbours. Turn every lamp off. The first of you to finish wins it for the squad.',
      parts: Object.fromEntries(ROLES.map((role, i) => [role, `${cellName(presses[i]!, size)} is one of the ${count} switches in the shortest known way out.`])),
      board: { kind: 'lights', size, on: [...on] },
      answers: [lampsToText(presses)],
      hints: [`${names([presses[4]!])} is one of the switches too.`, `So is ${names([presses[5]!])}.`],
      submitRole: null,
    };
  }
}

function breaker(r: Random, difficulty: number): Puzzle {
  const slots = level(difficulty, [4, 4, 5]);
  const digits = level(difficulty, [6, 8, 8]);
  const tries = level(difficulty, [8, 7, 8]);
  const code = Array.from({ length: slots }, () => between(r, 1, digits));
  const kinds = new Set(code).size;
  const absent = pick(r, Array.from({ length: digits }, (_, i) => i + 1).filter((d) => !code.includes(d)));
  const [a, b] = shuffle(r, code.map((_, i) => i)).slice(0, 2).sort((x, y) => x - y) as [number, number];
  return {
    shared: `Crack the ${slots}-digit code in ${tries} tries. The lock says how close each try was, and everyone sees every try.`,
    parts: {
      gunner: `${absent} is not in the code.`,
      scout: `Digits number ${a + 1} and ${b + 1} add up to ${code[a]! + code[b]!}.`,
      decoder: 'You enter the tries. Ask the others what they know first.',
      medic: kinds === slots ? 'No digit is used twice.' : `The code uses only ${kinds} different ${kinds === 1 ? 'digit' : 'digits'}.`,
    },
    board: { kind: 'breaker', slots, digits, tries },
    answers: [code.join('')],
    hints: shuffle(r, code.map((d, i) => `Digit number ${i + 1} is ${d}.`)).slice(0, 2),
    submitRole: 'decoder',
  };
}

function echo(r: Random, difficulty: number): Puzzle {
  const beats = level(difficulty, [8, 10, 12]);
  const silent = level(difficulty, [0, 1, 2]);
  const row = shuffle(r, [...ROLES.map((_, i) => i + 1), ...Array<number>(silent).fill(0), ...Array.from({ length: beats - 4 - silent }, () => between(r, 1, 4))]);
  return {
    shared: `One signal runs through all four phones. Each of you hears only your own beats. Put the ${beats} beats back in order.${silent ? ' Some beats are silent.' : ''}`,
    parts: everyone('Watch for your colour and count the beats.'),
    intel: Object.fromEntries(ROLES.map((role, i) => [role, row.flatMap((v, at) => (v === i + 1 ? [at] : []))])),
    board: { kind: 'echo', beats, stepMs: level(difficulty, [800, 650, 520]) },
    answers: [row.join('')],
    hints: shuffle(r, row.map((v, i) => `Beat ${i + 1} ${v ? `belongs to ${ROLE_INFO[ROLES[v - 1]!].name}` : 'is silent'}.`)).slice(0, 2),
    submitRole: null,
  };
}

function shortest(size: number, from: number, to: number, watched: ReadonlySet<number>): string | null {
  const routes = new Map([[from, '']]);
  for (const cell of routes.keys()) {
    if (cell === to) return routes.get(cell)!;
    for (const m of MOVES) {
      const next = walk(size, cell, m)?.[1];
      if (next !== undefined && !watched.has(next) && !routes.has(next)) routes.set(next, routes.get(cell)! + m);
    }
  }
  return null;
}

function cameras(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [6, 7, 8]);
  const count = level(difficulty, [14, 19, 26]);
  const from = size * (size - 1);
  const to = size - 1;
  const straight = 2 * (size - 1);
  const free = [...Array(size ** 2).keys()].filter((c) => c !== from && c !== to);
  let best: { route: string; watched: number[] } | undefined;
  // The longest detour out of a few hundred floors makes the obvious way fail.
  for (let i = 0; i < 400 || !best; i++) {
    const watched = shuffle(r, free).slice(0, count);
    const route = shortest(size, from, to, new Set(watched));
    if (route && (!best || route.length > best.route.length)) best = { route, watched };
    if (best && best.route.length >= straight + level(difficulty, [2, 4, 6])) break;
  }
  const { route, watched } = best;
  const cells = walk(size, from, route)!;
  return {
    shared: 'Each of you controls one camera and sees only the squares it watches. Find a way from the door to the vault that none of the four can see.',
    parts: everyone('Your camera watches these squares. Read them out.'),
    intel: deal(r, watched),
    board: { kind: 'cameras', size, from, to },
    answers: [route],
    hints: [1, 2].map((n) => `A safe way goes through ${cellName(cells[Math.floor((cells.length * n) / 3)]!, size)}.`),
    submitRole: null,
  };
}

interface Clue { text: string; holds: (at: (agent: number) => number) => boolean }

function permutations(n: number): number[][] {
  if (n === 0) return [[]];
  return permutations(n - 1).flatMap((p) => Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]));
}

function lineup(r: Random, difficulty: number): Puzzle {
  const n = level(difficulty, [5, 6, 6]);
  const agents = shuffle(r, AGENTS).slice(0, n);
  const name = (i: number) => agents[i]!;
  // truth[agent] is that agent's place, counted from the left.
  const truth = shuffle(r, [...Array(n).keys()]);
  const pool: (Clue & { strong?: boolean })[] = [];
  for (let a = 0; a < n; a++) {
    pool.push({ text: `${name(a)} is not at either end.`, holds: (at) => at(a) > 0 && at(a) < n - 1 });
    pool.push({ text: `${name(a)} is at one of the ends.`, holds: (at) => at(a) === 0 || at(a) === n - 1 });
    pool.push({ text: `${name(a)} is in place 1, 3 or 5.`, holds: (at) => at(a) % 2 === 0 });
    for (let b = 0; b < n; b++) {
      if (a === b) continue;
      pool.push({ text: `${name(a)} is somewhere to the left of ${name(b)}.`, holds: (at) => at(a) < at(b) });
      pool.push({ text: `${name(a)} is directly to the left of ${name(b)}.`, holds: (at) => at(a) + 1 === at(b), strong: true });
      if (a > b) continue;
      pool.push({ text: `${name(a)} and ${name(b)} are not next to each other.`, holds: (at) => Math.abs(at(a) - at(b)) !== 1 });
      pool.push({ text: `${name(a)} and ${name(b)} are next to each other.`, holds: (at) => Math.abs(at(a) - at(b)) === 1 });
      pool.push({ text: `Exactly two people stand between ${name(a)} and ${name(b)}.`, holds: (at) => Math.abs(at(a) - at(b)) === 3 });
    }
  }
  const usable = pool.filter((c) => c.holds((a) => truth[a]!) && !(difficulty === 3 && c.strong));
  const orders = permutations(n);
  const left = (clues: Clue[]) => orders.filter((o) => clues.every((c) => c.holds((a) => o[a]!))).length;
  for (;;) {
    let chosen: Clue[] = [];
    let open = orders;
    for (const c of shuffle(r, usable)) {
      const next = open.filter((o) => c.holds((a) => o[a]!));
      if (next.length === open.length) continue;
      chosen.push(c);
      open = next;
      if (open.length === 1) break;
    }
    for (const c of chosen) {
      const without = chosen.filter((x) => x !== c);
      if (without.length >= 4 && left(without) === 1) chosen = without;
    }
    if (open.length !== 1 || chosen.length < 4 || chosen.length > 8) continue;
    const hands = deal(r, chosen.map((c) => c.text));
    const order = [...Array(n).keys()].sort((a, b) => truth[a]! - truth[b]!);
    return {
      shared: `${n} agents stood in a row. Each of you has a witness. Put the agents in order, left to right.`,
      parts: Object.fromEntries(ROLES.map((role) => [role, hands[role].join('\n')])),
      board: { kind: 'lineup', agents },
      answers: [order.map((i) => name(i)[0]).join('')],
      hints: shuffle(r, order.map((i, at) => `${name(i)} is in place ${at + 1}.`)).slice(0, 2),
      submitRole: null,
    };
  }
}

function display(r: Random, difficulty: number, submitRole: Role | null): Puzzle {
  const code = Array.from({ length: level(difficulty, [4, 5, 6]) }, () => between(r, 0, 9));
  const lit = shuffle(r, code.flatMap((d, i) => DIGIT_SEGMENTS[d]!.map((s) => i * 7 + s)));
  const intel = deal(r, lit);
  if (difficulty > 1) {
    // Ghosts are shown to exactly two people, so they cancel out.
    const dark = shuffle(r, Array.from({ length: code.length * 7 }, (_, i) => i).filter((s) => !lit.includes(s)));
    for (const s of dark.slice(0, level(difficulty, [0, 6, 9]))) for (const role of shuffle(r, ROLES).slice(0, 2)) intel[role].push(s);
  }
  for (const role of ROLES) intel[role].sort((a, b) => a - b);
  return {
    shared: difficulty > 1
      ? 'A broken display. Each of you sees some segments. A segment that two of you see is a ghost: it is off. Rebuild the code.'
      : 'A broken display. Each of you sees some of the lit segments. Rebuild the code together.',
    parts: everyone('Your segments. Say the digit and the letter, such as 2G.'),
    intel,
    board: { kind: 'display', digits: code.length },
    answers: [code.join('')],
    hints: shuffle(r, code.map((d, i) => `Digit number ${i + 1} is ${d}.`)).slice(0, 2),
    submitRole,
  };
}

export function makePuzzle(def: Pick<MissionDef, 'type' | 'difficulty'> & Partial<Pick<MissionDef, 'question' | 'answers'>>, r: Random, submitRole: Role | null = null): Puzzle | null {
  switch (def.type) {
    case 'laser': return laser(r, def.difficulty);
    case 'circuit': return circuit(r, def.difficulty);
    case 'lights': return lights(r, def.difficulty);
    case 'breaker': return breaker(r, def.difficulty);
    case 'echo': return echo(r, def.difficulty);
    case 'cameras': return cameras(r, def.difficulty);
    case 'lineup': return lineup(r, def.difficulty);
    case 'display': return display(r, def.difficulty, submitRole);
    case 'question': return { shared: def.question ?? '', parts: {}, answers: def.answers ?? [], submitRole: null };
    case 'relay': return null;
  }
}

/** A puzzle one person can solve alone, for recovery and open broadcasts. */
export function soloPuzzle(r: Random, hard: boolean): { prompt: string; answer: string } {
  const kinds = [
    () => {
      const a = between(r, 3, hard ? 9 : 6);
      const b = between(r, 2, hard ? 15 : 9) * (r() < 0.4 ? -1 : 1);
      const xs = shuffle(r, [3, 4, 5, 6, 7, 8, 9, 11, 12]).slice(0, 4).sort((p, q) => p - q);
      return { prompt: `The same rule every time. ${xs.slice(0, 3).map((v) => `${v} gives ${a * v + b}`).join(', ')}. What does ${xs[3]} give?`, answer: String(a * xs[3]! + b) };
    },
    () => {
      const star = between(r, 4, hard ? 14 : 9);
      const dot = between(r, 3, hard ? 12 : 8);
      return { prompt: `★ + ★ + ● = ${2 * star + dot}, and ★ + ● + ● = ${star + 2 * dot}. What is ★ × ●?`, answer: String(star * dot) };
    },
    () => {
      const add = between(r, 2, hard ? 9 : 5);
      const row = [between(r, 2, 6)];
      for (let i = 0; i < 5; i++) row.push(i % 2 ? row[i]! + add : row[i]! * 2);
      return { prompt: `What comes next? ${row.slice(0, 5).join(', ')}`, answer: String(row[5]) };
    },
    () => {
      const [a, b, together] = pick(r, [[12, 18, 36], [8, 12, 24], [10, 15, 30], [9, 12, 36], [6, 14, 42], [15, 20, 60], [14, 21, 42]] as const);
      const start = 21 * 60 + between(r, 1, 11) * 5;
      const end = start + together;
      const text = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
      return { prompt: `Two guards leave the desk at ${text(start)}. One is back every ${a} minutes, the other every ${b}. When are they next back together?`, answer: text(end) };
    },
  ];
  if (hard) {
    kinds.push(() => {
      const word = pick(r, WORDS);
      const by = between(r, 2, 6);
      return { prompt: `A is 1, B is 2 and so on, but every number here is ${by} too high: ${[...word].map((c) => c.charCodeAt(0) - 64 + by).join(' ')}. Which word is it?`, answer: word };
    });
  }
  return pick(r, kinds)();
}
