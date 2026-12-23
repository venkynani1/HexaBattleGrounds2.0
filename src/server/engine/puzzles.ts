import type { MissionDef } from '../../shared/campus.ts';
import {
  around, cageHolds, cellName, GATES, lineCells, lineName, MOVES, packCage, packLine, portName, readPairs, ROTOR_STEPS, routeCost, runStep, signals, trace, walk,
} from '../../shared/boards.ts';
import type { Board, CageRule, Mirror, RotorStep } from '../../shared/boards.ts';
import { ROLES } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import { between, pick, shuffle } from './ids.ts';
import type { Random } from './ids.ts';
import { linesOf, solveBlueprint, solveCages, solveGuards, solveMines, TooHard } from './solvers.ts';
import type { Puzzle } from './state.ts';

/* Every challenge is generated, so no two squads get the same one, and every one of them is checked to be solvable. */

const WORDS = [
  'ANCHOR', 'BEACON', 'BRIDGE', 'CANDLE', 'CARBON', 'COBALT', 'COPPER', 'DAGGER', 'EMBER', 'FALCON', 'FILTER', 'HARBOR', 'INDIGO', 'LEDGER', 'MAGNET',
  'MARBLE', 'NEBULA', 'ORBIT', 'ORCHID', 'PARCEL', 'PRISM', 'QUARTZ', 'RADAR', 'RAVEN', 'SHADOW', 'SIGNAL', 'SILVER', 'SUMMIT', 'TUNNEL', 'VELVET', 'VORTEX', 'ZENITH',
] as const;
/** Long enough that nobody guesses them halfway through. */
const SECRETS = [
  ['ANCHOR', 'BRIDGE', 'CANDLE', 'COBALT', 'DAGGER', 'FALCON', 'HARBOR', 'INDIGO', 'MAGNET', 'NEBULA', 'ORCHID', 'QUARTZ', 'SHADOW', 'SUMMIT', 'TUNNEL', 'VELVET', 'VORTEX', 'ZENITH', 'JIGSAW', 'PYTHON', 'WALNUT', 'GLIDER', 'KERNEL', 'RIDDLE'],
  ['BLANKET', 'CAPTAIN', 'CRYSTAL', 'DIAMOND', 'ECLIPSE', 'FORTUNE', 'GRAVITY', 'HORIZON', 'JOURNEY', 'KINGDOM', 'LANTERN', 'MYSTERY', 'NETWORK', 'OCTOBER', 'PHANTOM', 'QUANTUM', 'RAINBOW', 'SILENCE', 'THUNDER', 'VOLCANO', 'WHISPER', 'BALCONY', 'PENGUIN', 'COMPASS'],
  ['ALPHABET', 'BLIZZARD', 'CHAMPION', 'DAYLIGHT', 'ELEPHANT', 'FIREWALL', 'GOLDFISH', 'HERITAGE', 'KEYBOARD', 'LABYRINTH', 'MIDNIGHT', 'NOTEBOOK', 'OVERTIME', 'PASSWORD', 'QUADRANT', 'SAPPHIRE', 'TRIANGLE', 'UMBRELLA', 'WATERFALL', 'CROSSWORD', 'BLUEPRINT', 'ADVENTURE', 'SATELLITE', 'TELESCOPE'],
] as const;
/** Every codename starts with its own letter, so that a slip of the tongue is easy to hear. */
const AGENTS = ['ARROW', 'BLAZE', 'COMET', 'DRIFT', 'ECHO', 'FROST', 'GHOST', 'HAVOC', 'JINX', 'KODA', 'LYNX', 'MANTA', 'NOVA', 'ONYX', 'PIXEL', 'RAVEN', 'SABLE', 'TALON', 'VIPER', 'WREN', 'ZEPHYR'] as const;

export const normalise = (text: string): string => text.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

export const matches = (answers: string[], given: string): boolean => {
  const g = normalise(given);
  return g.length > 0 && answers.some((a) => normalise(a) === g);
};

/** A route may have more than one solution, and a switch panel is lit or it is not, so those are played, not compared. */
export function solves(p: Puzzle, given: string): boolean {
  const { board } = p;
  const intel = Object.values(p.intel ?? {}).flat();
  switch (board?.kind) {
    case 'getaway': {
      const cells = walk(board.size, board.from, given.toUpperCase());
      return cells?.at(-1) === board.to && new Set(cells).size === cells.length && routeCost(cells, readPairs(intel)) <= board.budget;
    }
    case 'gates': {
      if (given.length !== board.switches || /[^01]/.test(given)) return false;
      const all = signals(board, readPairs(intel), [...given].map((c) => c === '1'));
      return board.lamps.every((l) => all[l]);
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
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const marks = (cells: boolean[]): string => cells.map(Number).join('');

/** Draws boards until one has exactly one solution. */
function draw<T>(make: () => T | null): T {
  for (;;) {
    try {
      const made = make();
      if (made) return made;
    } catch (e) { if (!(e instanceof TooHard)) throw e; }
  }
}

function laser(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [6, 6, 7]);
  const beams = 3;
  const count = level(difficulty, [13, 17, 23]);
  const bends = level(difficulty, [2, 3, 4]);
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
      shared: 'Each of you can see some of the mirrors. Share them, then follow all three beams to where they leave the floor.',
      parts: everyone('Your mirrors. Call out the square and which way each one leans.'),
      intel: deal(r, order.map((c) => c * 2 + mirrors.get(c)!)),
      board: { kind: 'laser', size, entries },
      answers: [exits.map(portName).join('')],
      hints: exits.map((e, i) => `Beam ${i + 1} leaves at ${portName(e)}.`),
      submitRole: null,
    };
  }
}

function breaker(r: Random, difficulty: number): Puzzle {
  const slots = level(difficulty, [5, 5, 6]);
  const digits = level(difficulty, [7, 9, 9]);
  const tries = level(difficulty, [8, 8, 9]);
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

function cages(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [4, 5, 5]);
  const largest = level(difficulty, [3, 3, 4]);
  const torn = level(difficulty, [0, 0, 3]);
  return draw(() => {
    const [rows, columns, names] = [shuffle(r, range(size)), shuffle(r, range(size)), shuffle(r, range(size))];
    const grid = range(size ** 2).map((c) => names[(rows[Math.floor(c / size)]! + columns[c % size]!) % size]! + 1);
    const owner: number[] = Array(size ** 2).fill(-1);
    let count = 0;
    for (const first of shuffle(r, range(size ** 2))) {
      if (owner[first] !== -1) continue;
      const cells = [first];
      const wanted = between(r, 2, largest);
      while (cells.length < wanted) {
        const next = shuffle(r, cells.flatMap((c) => [...MOVES].flatMap((m) => walk(size, c, m)?.[1] ?? []))).find((c) => owner[c] === -1 && !cells.includes(c));
        if (next === undefined) break;
        cells.push(next);
      }
      if (cells.length === 1) return null;
      for (const c of cells) owner[c] = count;
      count += 1;
    }
    const rules: CageRule[] = range(count).map((cage) => {
      const values = grid.filter((_, i) => owner[i] === cage);
      const totals = [values.reduce((a, b) => a + b, 0), values.reduce((a, b) => a * b, 1), Math.abs(values[0]! - values[1]!), Math.max(...values) / Math.min(...values)];
      const op = pick(r, [0, 1, 1, 2, 3, 3].filter((o) => Number.isInteger(totals[o]) && cageHolds(values, o, totals[o]!)));
      return { cage, op, total: totals[op]! };
    });
    for (const rule of shuffle(r, rules).slice(0, torn)) rule.op = 4;
    if (solveCages(size, owner, rules).length !== 1) return null;
    const spots = shuffle(r, range(size ** 2));
    return {
      shared: `Fill the grid with 1 to ${size}. No number repeats in a row or a column. Each outlined block must make its total, and each of you knows some of the totals.${torn ? ' A question mark means the operation is torn off.' : ''}`,
      parts: everyone('Your totals. Read each one out with the first square of its block. For − and ÷, the bigger number comes first.'),
      intel: deal(r, shuffle(r, rules).map(packCage)),
      board: { kind: 'cages', size, cages: owner },
      answers: [grid.join('')],
      hints: spots.slice(0, 2).map((c) => `${cellName(c, size)} is ${grid[c]}.`),
      submitRole: null,
    };
  });
}

function mines(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [6, 7, 8]);
  const count = level(difficulty, [9, 13, 17]);
  const keep = level(difficulty, [16, 20, 24]);
  return draw(() => {
    const spots = shuffle(r, range(size ** 2));
    const mined = new Set(spots.slice(0, count));
    const numbers = new Map(spots.slice(count).map((c) => [c, around(size, c).filter((n) => mined.has(n)).length]));
    // Numbers disappear one by one for as long as the rest still prove where every mine is.
    for (const c of shuffle(r, [...numbers.keys()])) {
      if (numbers.size <= keep) break;
      const n = numbers.get(c)!;
      numbers.delete(c);
      let single = false;
      try { single = solveMines(size, count, numbers).length === 1; } catch (e) { if (!(e instanceof TooHard)) throw e; }
      if (!single) numbers.set(c, n);
    }
    if (numbers.size > keep + 6) return null;
    const hidden = shuffle(r, [...mined]);
    return {
      shared: `${count} mines lie under this floor. A number counts the mines in the squares around it, corners included. Mark every mine. Each of you sees some of the numbers.`,
      parts: everyone('Your numbers. Every numbered square is safe.'),
      intel: deal(r, shuffle(r, [...numbers]).map(([c, n]) => c * 10 + n)),
      board: { kind: 'mines', size, mines: count },
      answers: [marks(range(size ** 2).map((c) => mined.has(c)))],
      hints: hidden.slice(0, 2).map((c) => `There is a mine under ${cellName(c, size)}.`),
      submitRole: null,
    };
  });
}

function blueprint(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [6, 7, 8]);
  return draw(() => {
    const filled = range(size ** 2).map(() => r() < 0.57);
    const lines = linesOf(size, filled);
    if (lines.includes('0') || solveBlueprint(size, lines).length !== 1) return null;
    const row = between(r, 0, size - 1);
    const column = between(r, 0, size - 1);
    const read = (line: number): string => `${lineName(line, size)} looks like this: ${lineCells(line, size).map((c) => (filled[c] ? '■' : '□')).join('')}`;
    return {
      shared: 'Rebuild the blueprint. The numbers of a row or column are the lengths of its filled blocks, in order, with at least one gap between blocks. Each of you holds some of the lines.',
      parts: everyone('Your lines. “2 1” means two filled squares together, a gap, then one more.'),
      intel: deal(r, shuffle(r, lines.map((text, line) => packLine(line, text)))),
      board: { kind: 'blueprint', size },
      answers: [marks(filled)],
      hints: [read(row), read(size + column)],
      submitRole: null,
    };
  });
}

function guards(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [7, 8, 9]);
  const facts = level(difficulty, [10, 10, 11]);
  return draw(() => {
    const at = shuffle(r, range(size));
    if (at.some((x, y) => y > 0 && Math.abs(x - at[y - 1]!) < 2)) return null;
    const areas: number[] = Array(size ** 2).fill(-1);
    const names = shuffle(r, range(size));
    at.forEach((x, y) => { areas[y * size + x] = names[y]!; });
    while (areas.includes(-1)) {
      const from = pick(r, areas.flatMap((a, c) => (a === -1 ? [] : [c])));
      const to = walk(size, from, pick(r, [...MOVES]))?.[1];
      if (to !== undefined && areas[to] === -1) areas[to] = areas[from]!;
    }
    const posts = new Set(at.map((x, y) => y * size + x));
    const all = solveGuards(size, areas, new Set(), 400);
    if (all.length > 399 || all.length < 5) return null;
    // Each report rules out at least one wrong plan. Together they leave only the right one.
    const empty = new Set<number>();
    let wrong = all.map((s) => s.map((x, y) => y * size + x)).filter((s) => s.some((c) => !posts.has(c)));
    while (wrong.length) {
      const c = pick(r, wrong[0]!.filter((x) => !posts.has(x)));
      empty.add(c);
      wrong = wrong.filter((s) => !s.includes(c));
    }
    if (empty.size < 4 || empty.size > facts) return null;
    const order = [...empty, ...shuffle(r, range(size ** 2).filter((c) => !posts.has(c) && !empty.has(c)))].slice(0, facts);
    const told = shuffle(r, [...posts]);
    return {
      shared: `Post ${size} guards: one in every row, one in every column and one in every coloured area. No two guards may touch, not even at a corner. Each of you knows some squares that must stay empty.`,
      parts: everyone('These squares must stay empty. Read them out.'),
      intel: deal(r, order),
      board: { kind: 'guards', size, areas },
      answers: [at.map((x) => x + 1).join('')],
      hints: told.slice(0, 2).map((c) => `A guard stands on ${cellName(c, size)}.`),
      submitRole: null,
    };
  });
}

/** The step that a machine has to run to undo what the squad will do. */
const undo = (s: RotorStep, length: number): RotorStep => ({ kind: s.kind, a: s.kind === 6 ? length - s.a : -s.a, b: -s.b });

function rotor(r: Random, difficulty: number, submitRole: Role | null): Puzzle {
  const word = pick(r, level<readonly string[]>(difficulty, [...SECRETS]));
  // Two steps move the letters about and two change them, in any order.
  const moving = shuffle(r, [0, 1, 6]).slice(0, 2);
  const changing = shuffle(r, level(difficulty, [[2, 3, 3], [2, 4, 5], [4, 5]])).slice(0, 2);
  const steps = shuffle(r, [...moving, ...changing]).map((kind): RotorStep => ({
    kind, a: kind === 6 ? between(r, 2, word.length - 2) : kind === 5 ? between(r, 1, 3) : kind > 2 ? between(r, 3, 11) : 0, b: kind === 4 ? between(r, 2, 9) : 0,
  }));
  if (new Set(steps.map((s) => s.kind)).size < 4) return rotor(r, difficulty, submitRole);
  const text = steps.toReversed().reduce((t, s) => runStep(t, undo(s, word.length)), word);
  const [a, b] = shuffle(r, range(word.length));
  const order = shuffle(r, ROLES);
  return {
    shared: 'The cipher machine has garbled a word. Undo it in four steps, in the right order. Each of you holds one step, and it only works on the result of the step before.',
    parts: Object.fromEntries(order.map((role, i) => [role, `Step ${i + 1}: ${ROTOR_STEPS[steps[i]!.kind]!.say(steps[i]!.a, steps[i]!.b)}`])),
    board: { kind: 'rotor', text },
    answers: [word],
    hints: [`After step 1 the message reads ${runStep(text, steps[0]!)}.`, `In the finished word, letter ${a! + 1} is ${word[a!]} and letter ${b! + 1} is ${word[b!]}.`],
    submitRole,
  };
}

function gates(r: Random, difficulty: number): Puzzle {
  const switches = level(difficulty, [5, 6, 7]);
  const rows = level(difficulty, [[4, 3], [5, 4], [6, 4, 2]]);
  return draw(() => {
    const wires: [number, number][] = [];
    let above = range(switches);
    for (const count of rows) {
      // Neighbours are wired together, which keeps the drawing readable, and everything above gets used.
      const pairs = range(count).map((i): [number, number] => {
        const a = Math.round((i * (above.length - 2)) / Math.max(1, count - 1));
        const far = a + 1 + Number(a + 2 < above.length && r() < 0.35);
        return [above[a]!, above[far]!];
      });
      if (above.some((s) => !pairs.flat().includes(s))) return null;
      above = range(count).map((i) => switches + wires.length + i);
      wires.push(...pairs);
    }
    const board: Extract<Board, { kind: 'gates' }> = { kind: 'gates', switches, gates: wires, rows, lamps: above };
    const types = new Map(wires.map((_, i) => [i, between(r, 0, GATES.length - 1)]));
    const right = range(2 ** switches).map((bits) => range(switches).map((i) => Boolean(bits & (1 << i)))).filter((on) => { const all = signals(board, types, on); return above.every((l) => all[l]); });
    if (right.length !== 1) return null;
    const on = right[0]!;
    if (new Set(on).size === 1) return null;
    const told = shuffle(r, range(switches));
    return {
      shared: `Set the ${switches} switches so that every lamp lights up. Only one setting works. Each of you knows what some of the gates do.`,
      parts: everyone('Your gates, by number.'),
      intel: deal(r, shuffle(r, [...types]).map(([i, t]) => i * 10 + t)),
      board,
      answers: [marks(on)],
      hints: told.slice(0, 2).map((i) => `Switch ${String.fromCharCode(65 + i)} is ${on[i] ? 'on' : 'off'}.`),
      submitRole: null,
    };
  });
}

/** What a suspect can claim about two others. `lies` answers whether someone lies. */
export const CLAIMS: { say: (a: string, b: string) => string; holds: (a: boolean, b: boolean) => boolean }[] = [
  { say: (a) => `${a} is lying.`, holds: (a) => a },
  { say: (a, b) => `Exactly one of ${a} and ${b} is lying.`, holds: (a, b) => a !== b },
  { say: (a, b) => `${a} and ${b} are the same: both honest, or both liars.`, holds: (a, b) => a === b },
  { say: (a, b) => `At least one of ${a} and ${b} is lying.`, holds: (a, b) => a || b },
  { say: (a, b) => `${a} and ${b} are both honest.`, holds: (a, b) => !a && !b },
];

function liars(r: Random, difficulty: number): Puzzle {
  const n = level(difficulty, [6, 7, 8]);
  const told = difficulty < 3;
  return draw(() => {
    const names = shuffle(r, AGENTS).slice(0, n);
    const lies = range(n).map(() => r() < 0.5);
    const count = lies.filter(Boolean).length;
    if (count < 2 || count > n - 2) return null;
    const claims = range(n).map((i) => {
      const others = shuffle(r, range(n).filter((x) => x !== i));
      const fits = shuffle(r, range(CLAIMS.length)).find((k) => CLAIMS[k]!.holds(lies[others[0]!]!, lies[others[1]!]!) !== lies[i]);
      return { a: others[0]!, b: others[1]!, kind: fits ?? 0 };
    });
    const fits = range(2 ** n).map((bits) => range(n).map((i) => Boolean(bits & (1 << i))))
      .filter((x) => (!told || x.filter(Boolean).length === count) && claims.every((c, i) => CLAIMS[c.kind]!.holds(x[c.a]!, x[c.b]!) !== x[i]));
    if (fits.length !== 1) return null;
    const hands = deal(r, shuffle(r, claims.map((c, i) => `${names[i]} says: “${CLAIMS[c.kind]!.say(names[c.a]!, names[c.b]!)}”`)));
    const shown = shuffle(r, range(n));
    return {
      shared: `${n} suspects. Honest ones only say true things, liars only say false things. ${told ? `Exactly ${count} of them are liars.` : 'Nobody knows how many are liars.'} Each of you took some of the statements. Find every liar.`,
      parts: Object.fromEntries(ROLES.map((role) => [role, hands[role].join('\n')])),
      board: { kind: 'liars', suspects: names, liars: told ? count : null },
      answers: [marks(lies)],
      hints: shown.slice(0, 2).map((i) => `${names[i]} is ${lies[i] ? 'a liar' : 'honest'}.`),
      submitRole: null,
    };
  });
}

/** The cheapest way across, by always going on from the cheapest square reached so far. */
export function cheapest(size: number, from: number, to: number, costs: ReadonlyMap<number, number>): { route: string; cost: number } {
  const best = new Map([[from, { route: '', cost: 0 }]]);
  const done = new Set<number>();
  for (;;) {
    let here = -1;
    for (const [c, b] of best) if (!done.has(c) && (here < 0 || b.cost < best.get(here)!.cost)) here = c;
    const at = best.get(here)!;
    if (here === to) return at;
    done.add(here);
    for (const m of MOVES) {
      const next = walk(size, here, m)?.[1];
      if (next === undefined || done.has(next)) continue;
      const cost = at.cost + (costs.get(next) ?? 9);
      if (cost < (best.get(next)?.cost ?? Infinity)) best.set(next, { route: at.route + m, cost });
    }
  }
}

function getaway(r: Random, difficulty: number): Puzzle {
  const size = level(difficulty, [5, 6, 7]);
  const from = size * (size - 1);
  const to = size - 1;
  const extra = 2;
  return draw(() => {
    // Mostly expensive, with cheap back streets: the way that looks short is never the right one.
    const costs = new Map(range(size ** 2).filter((c) => c !== from).map((c) => [c, r() < 0.45 ? between(r, 1, 3) : between(r, 5, 9)]));
    const { route, cost } = cheapest(size, from, to, costs);
    if (route.length < 2 * (size - 1) + extra) return null;
    const cells = walk(size, from, route)!;
    return {
      shared: `Drive from the vault to the exit for ${cost} or less. Every square you enter costs its toll, the exit too. Each of you knows some of the tolls. The short way is too expensive.`,
      parts: everyone('Your tolls. Every square you drive onto costs this much.'),
      intel: deal(r, shuffle(r, [...costs]).map(([c, n]) => c * 10 + n)),
      board: { kind: 'getaway', size, from, to, budget: cost },
      answers: [route],
      hints: [1, 2].map((n) => `A cheap way goes through ${cellName(cells[Math.floor((cells.length * n) / 3)]!, size)}.`),
      submitRole: null,
    };
  });
}

export function makePuzzle(def: Pick<MissionDef, 'type' | 'difficulty'> & Partial<Pick<MissionDef, 'question' | 'answers'>>, r: Random, submitRole: Role | null = null): Puzzle | null {
  switch (def.type) {
    case 'cages': return cages(r, def.difficulty);
    case 'mines': return mines(r, def.difficulty);
    case 'blueprint': return blueprint(r, def.difficulty);
    case 'guards': return guards(r, def.difficulty);
    case 'rotor': return rotor(r, def.difficulty, submitRole);
    case 'gates': return gates(r, def.difficulty);
    case 'liars': return liars(r, def.difficulty);
    case 'getaway': return getaway(r, def.difficulty);
    case 'laser': return laser(r, def.difficulty);
    case 'breaker': return breaker(r, def.difficulty);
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
