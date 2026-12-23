import type { MissionDef } from '../../shared/campus.ts';
import { ROLES, ROLE_INFO } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import { between, pick, shuffle } from './ids.ts';
import type { Random } from './ids.ts';
import type { Puzzle } from './state.ts';

const WORDS = [
  'ANCHOR', 'BEACON', 'BRIDGE', 'CANDLE', 'CARBON', 'COBALT', 'COPPER', 'CURTAIN', 'DAGGER', 'DOSSIER', 'ECLIPSE', 'EMBER', 'FALCON',
  'FILTER', 'GLACIER', 'GRANITE', 'HARBOUR', 'HORIZON', 'INDIGO', 'JUPITER', 'KEYSTONE', 'LANTERN', 'LEDGER', 'MAGNET', 'MARBLE', 'MERCURY',
  'MONSOON', 'NEBULA', 'ORBIT', 'ORCHID', 'PARCEL', 'PHANTOM', 'PRISM', 'QUARTZ', 'RADAR', 'RAVEN', 'SAFFRON', 'SHADOW', 'SIGNAL', 'SILVER',
  'SPARROW', 'STAPLER', 'SUMMIT', 'TEMPEST', 'THUNDER', 'TUNNEL', 'UMBRELLA', 'VELVET', 'VORTEX', 'WHISPER', 'WINDOW', 'ZENITH',
] as const;
const KEYS = ['MAP', 'KEY', 'FOX', 'INK', 'SKY', 'OAK'] as const;
const GLYPHS = ['●', '■', '▲', '★'] as const;

const shift = (word: string, by: (i: number) => number): string =>
  [...word].map((c, i) => String.fromCharCode(((((c.charCodeAt(0) - 65 + by(i)) % 26) + 26) % 26) + 65)).join('');

export const normalise = (text: string): string => text.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

export const matches = (answers: string[], given: string): boolean => {
  const g = normalise(given);
  return g.length > 0 && answers.some((a) => normalise(a) === g);
};

function vault(r: Random, difficulty: number): Puzzle {
  const digits = GLYPHS.map(() => between(r, 1, 9));
  const holders = shuffle(r, ROLES);
  const parts: Partial<Record<Role, string>> = {};
  holders.forEach((role, i) => {
    const d = digits[i]!;
    let text = `${GLYPHS[i]} = ${d}`;
    if (difficulty >= 2 && d > 1) {
      const a = between(r, 1, d - 1);
      text = `${GLYPHS[i]} = ${a} + ${d - a}`;
    }
    if (difficulty === 3 && i > 0) {
      const gap = d - digits[i - 1]!;
      text = gap === 0 ? `${GLYPHS[i]} equals ${GLYPHS[i - 1]}` : `${GLYPHS[i]} is ${Math.abs(gap)} ${gap > 0 ? 'more' : 'less'} than ${GLYPHS[i - 1]}`;
    }
    parts[role] = text;
  });
  const order = shuffle(r, [0, 1, 2, 3]);
  return {
    shared: `Enter the four digits in this order: ${order.map((i) => GLYPHS[i]).join(' ')}`,
    parts,
    answers: [order.map((i) => digits[i]).join('')],
    submitRole: null,
  };
}

function cipher(r: Random, difficulty: number, submitRole: Role): Puzzle {
  const word = pick(r, WORDS);
  const by = between(r, 3, 12);
  const key = pick(r, KEYS);
  const vigenere = difficulty === 3;
  const reversed = difficulty === 2;
  const source = reversed ? [...word].reverse().join('') : word;
  const text = vigenere ? shift(source, (i) => key.charCodeAt(i % key.length) - 65) : shift(source, () => by);
  return {
    shared: `Recover the original word. ${ROLE_INFO[submitRole].name} enters it.`,
    parts: {
      decoder: `Intercepted text: ${text}`,
      scout: vigenere
        ? `The key word is ${key}, repeated under the text. Shift each letter back by its key letter, where A is 0.`
        : `Shift every letter back by ${by}.`,
      gunner: `The original word starts with ${word[0]}.`,
      medic: reversed ? 'After shifting, read the word backwards.' : `The original word ends with ${word.at(-1)}.`,
    },
    answers: [word],
    submitRole,
  };
}

function signal(r: Random, difficulty: number): Puzzle {
  let a = between(r, 2, 12);
  const n = between(r, 3, 9);
  let terms: number[];
  // The limits below keep every sequence to one sensible reading. 6, 9, 15, 24 could continue 36 or 39.
  if (difficulty === 1) terms = [0, 1, 2, 3, 4].map((i) => a + i * n);
  else if (difficulty === 2) {
    const g = between(r, 1, 2);
    terms = [a];
    for (let i = 0; i < 4; i++) terms.push(terms[i]! + n + i * g);
  } else {
    if (3 * a === 2 * n) a += 1;
    terms = [a, n];
    for (let i = 2; i < 5; i++) terms.push(terms[i - 1]! + terms[i - 2]!);
  }
  const place = ['first', 'second', 'third', 'fourth'];
  return {
    shared: 'Four numbers follow a pattern. What is the fifth?',
    parts: Object.fromEntries(ROLES.map((role, i) => [role, `The ${place[i]} number is ${terms[i]}.`])),
    answers: [String(terms[4])],
    submitRole: null,
  };
}

function timed(r: Random, difficulty: number): Puzzle {
  const start = between(r, 6, 10 + difficulty * 5);
  const times = between(r, 2, 2 + difficulty);
  const minus = between(r, 3, 5 + difficulty * 3);
  const plus = between(r, 4, 9 + difficulty * 6);
  return {
    shared: 'Work in order: The Boss, The Stalker, The Hacker, The Clutch. Enter the final number before time runs out.',
    parts: {
      gunner: `Start with ${start}.`,
      scout: `Multiply by ${times}.`,
      decoder: `Take away ${minus}.`,
      medic: `Add ${plus}.`,
    },
    answers: [String(start * times - minus + plus)],
    submitRole: null,
  };
}

function specialists(r: Random): Puzzle {
  const rate = between(r, 2, 6);
  const seconds = between(r, 4, 12);
  const real = Array.from({ length: 4 }, () => String.fromCharCode(between(r, 65, 90))).join('');
  const at = between(r, 0, 3);
  const swapped = String.fromCharCode(((real.charCodeAt(at) - 65 + between(r, 1, 25)) % 26) + 65);
  const fake = real.slice(0, at) + swapped + real.slice(at + 1);
  const odd = between(r, 1, 5);
  const word = pick(r, WORDS.filter((w) => w.length <= 6));
  const by = between(r, 1, 4);
  const dose = pick(r, [5, 10, 15]);
  const doses = between(r, 3, 6);
  const from = between(r, 1, 3) * 5;
  return {
    shared: 'Everyone has their own task. Each of you enters your own answer.',
    parts: {
      gunner: `A drone passes ${rate} windows every second. How many windows does it pass in ${seconds} seconds?`,
      scout: `One of these signals is a fake. Which position is it in, 1 to 5?  ${[1, 2, 3, 4, 5].map((i) => (i === odd ? fake : real)).join('  ')}`,
      decoder: `Shift every letter back by ${by}: ${shift(word, () => by)}`,
      medic: `One dose restores ${dose} HP. How many doses take a patient from ${from} HP to ${from + dose * doses} HP?`,
    },
    answers: [],
    submitRole: null,
    roleAnswers: { gunner: String(rate * seconds), scout: String(odd), decoder: word, medic: String(doses) },
  };
}

export function makePuzzle(def: Pick<MissionDef, 'type' | 'difficulty' | 'question' | 'answers'>, r: Random, submitRole: Role = 'decoder'): Puzzle | null {
  switch (def.type) {
    case 'vault': return vault(r, def.difficulty);
    case 'cipher': return cipher(r, def.difficulty, submitRole);
    case 'signal': return signal(r, def.difficulty);
    case 'timed': return timed(r, def.difficulty);
    case 'roles': return specialists(r);
    case 'question': return { shared: def.question, parts: {}, answers: def.answers, submitRole: null };
    case 'relay': return null;
  }
}

/** A puzzle one person can solve alone, for recovery and open broadcasts. */
export function soloPuzzle(r: Random, hard: boolean): { prompt: string; answer: string } {
  if (hard && r() < 0.5) {
    const word = pick(r, WORDS);
    const by = between(r, 1, 5);
    return { prompt: `Shift every letter back by ${by}: ${shift(word, () => by)}`, answer: word };
  }
  const a = between(r, 2, hard ? 20 : 9);
  const n = between(r, 2, hard ? 12 : 6);
  return { prompt: `What comes next?  ${a}, ${a + n}, ${a + 2 * n}, ${a + 3 * n}`, answer: String(a + 4 * n) };
}
