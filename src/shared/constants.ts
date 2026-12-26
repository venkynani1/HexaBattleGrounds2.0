export const ROLES = ['gunner', 'scout', 'decoder', 'medic'] as const;
export type Role = (typeof ROLES)[number];

/** The one role whose camera can shoot, in matches that turn the camera shooter on. */
export const SHOOTER: Role = 'gunner';

export interface RoleInfo {
  name: string; category: string; line: string;
  /** What this player is responsible for. */
  duties: string[];
  /** What only this player can do. Each of these is enforced by the server. */
  abilities: string[];
}

/**
 * The names players see. The ids on the left are stored in the database and in finished matches, so they never change:
 * this table is the only place that connects them to a name.
 */
export const ROLE_INFO: Record<Role, RoleInfo> = {
  gunner: {
    name: 'The Boss', category: 'Commander', line: 'Makes the call. Everyone moves.',
    duties: ['Give the squad its orders', 'Watch mission progress', 'Enter the final code'],
    abilities: ['Squad orders', 'Buy hints', 'Final code'],
  },
  scout: {
    name: 'The Stalker', category: 'Scout and intelligence', line: 'Knows what is happening before you do.',
    duties: ['Track rival squads', 'Find hidden QR codes', 'Lead the squad to its next target'],
    abilities: ['QR pulse', 'Mission intel', 'Mark a target'],
  },
  decoder: {
    name: 'The Hacker', category: 'Puzzle specialist', line: 'The brain behind the operation.',
    duties: ['Work the code locks', 'Piece together everyone’s clues', 'Reopen jammed locks'],
    abilities: ['Code breaker', 'Lock override', 'Cipher keys'],
  },
  medic: {
    name: 'The Clutch', category: 'Support and recovery', line: 'Saves the squad when it all goes wrong.',
    duties: ['Watch the squad’s health', 'Run recovery missions', 'Manage medical supplies'],
    abilities: ['Heal', 'Revive', 'Recovery missions', 'Medkits'],
  },
};

/** Quick calls The Boss can send to every phone in the squad. None of them asks anyone to hurry. */
export const ORDERS = ['regroup', 'hold', 'split', 'target', 'heal'] as const;
export type Order = (typeof ORDERS)[number];
export const ORDER_INFO: Record<Order, string> = {
  regroup: 'Regroup on me', hold: 'Hold your position', split: 'Split up and explore', target: 'Go to the marked target', heal: 'Get to The Clutch and heal up',
};

export const SQUAD_SIZE = 4;
export const MAX_SQUADS = 40;

export const ITEMS = ['medkit', 'ammo', 'shield', 'pulse', 'cipherkey'] as const;
export type ItemKind = (typeof ITEMS)[number];

export const ITEM_INFO: Record<ItemKind, { name: string; use: string; targeted: boolean; role?: Role }> = {
  medkit: { name: 'Medkit', use: 'Restores 25 HP to anyone in your squad at this station.', targeted: true, role: 'medic' },
  ammo: { name: 'Ammo pack', use: `Refills ${ROLE_INFO[SHOOTER].name} straight away.`, targeted: false },
  shield: { name: 'Shield cell', use: 'Absorbs the next 25 damage for one squad member, outside the zone too.', targeted: true },
  pulse: { name: 'Pulse beacon', use: 'Recharges The Stalker’s pulse.', targeted: false, role: 'scout' },
  cipherkey: { name: 'Cipher key', use: 'Reveals one hint for an open mission, for free.', targeted: false, role: 'decoder' },
};

export const MISSION_TYPES = ['cages', 'mines', 'blueprint', 'guards', 'rotor', 'gates', 'liars', 'getaway', 'laser', 'breaker', 'relay', 'question'] as const;
export type MissionType = (typeof MISSION_TYPES)[number];

/** `limitSec` is the time a squad gets unless the Game Master sets another. 0 is no limit. */
export const MISSION_INFO: Record<MissionType, { name: string; limitSec: number; blurb: string }> = {
  cages: { name: 'Vault sums', limitSec: 420, blurb: 'A grid of numbers with secret totals. Each of you knows some of them.' },
  mines: { name: 'Minefield', limitSec: 420, blurb: 'Each of you sees some of the numbers. Together they prove where every mine is.' },
  blueprint: { name: 'Blueprint', limitSec: 480, blurb: 'Rebuild a hidden drawing from the row and column codes you each hold.' },
  guards: { name: 'Guard posts', limitSec: 420, blurb: 'One guard per row, column and area, and no two may touch. Your reports rule out the rest.' },
  rotor: { name: 'Cipher machine', limitSec: 420, blurb: 'Four steps turn nonsense back into a word. You each hold one step.' },
  gates: { name: 'Logic gates', limitSec: 420, blurb: 'Only one setting of the switches lights every lamp. You each know some of the gates.' },
  liars: { name: 'Interrogation', limitSec: 420, blurb: 'Some suspects always lie. Put your statements together and find them all.' },
  getaway: { name: 'Getaway route', limitSec: 420, blurb: 'Find the one cheap way out of the city. You each know some of the tolls.' },
  laser: { name: 'Laser vault', limitSec: 360, blurb: 'Each of you sees some of the mirrors. Work out where the beams come out.' },
  breaker: { name: 'Code breaker', limitSec: 420, blurb: 'A few tries, a lock that says how close you were, and one fact each.' },
  relay: { name: 'Courier route', limitSec: 0, blurb: 'Check in at a series of stations, in order.' },
  question: { name: 'Local knowledge', limitSec: 0, blurb: 'A question written by the Game Master.' },
};
export const LEVELS = ['Hard', 'Expert', 'Insane'] as const;

/** Campus files from before. Each retired type opens as the challenge closest to it. */
export const RETIRED_TYPES: Record<string, MissionType> = {
  vault: 'breaker', cipher: 'rotor', signal: 'rotor', timed: 'gates', roles: 'getaway',
  circuit: 'gates', lights: 'mines', echo: 'rotor', cameras: 'getaway', lineup: 'liars', display: 'cages',
};

export const WORLD_EVENTS = ['double_points', 'blackout', 'field_hospital', 'broadcast', 'supply_drop'] as const;
export type WorldEventKind = (typeof WORLD_EVENTS)[number];

export const WORLD_EVENT_INFO: Record<WorldEventKind, { name: string; blurb: string }> = {
  double_points: { name: 'Double points', blurb: 'Station missions pay double while this lasts.' },
  blackout: { name: 'Signal blackout', blurb: 'The Stalker’s pulse is jammed.' },
  field_hospital: { name: 'Field hospital', blurb: 'The Clutch heals and revives twice as often.' },
  broadcast: { name: 'Open broadcast', blurb: 'One puzzle for every squad, from anywhere on campus.' },
  supply_drop: { name: 'Supply drop', blurb: 'The first squads to check in there collect it.' },
};

/** Events with rules and rewards of their own, on top of the ones above. */
export const SPECIALS = ['photo', 'golden', 'sync', 'landmark', 'transmission', 'control'] as const;
/** How many of a squad have to stay checked in to hold a control zone. */
export const HOLDERS = 2;
/** A squad's own copy of a coded transmission is a mission with this in front of the event's id. */
export const EVENT_MISSION = 'event-';
export type SpecialKind = (typeof SPECIALS)[number];
export const SPECIAL_INFO: Record<SpecialKind, { name: string; blurb: string }> = {
  photo: { name: 'Prop photo', blurb: 'The first entry you accept wins. Squads can type the prop card’s code instead.' },
  golden: { name: 'Golden QR', blurb: 'One open station turns to gold. The first squad to scan it wins.' },
  sync: { name: 'Squad sync', blurb: 'All of a squad check in at one station and press together.' },
  landmark: { name: 'Mystery landmark', blurb: 'A clue leads to a station. Every squad that scans it scores.' },
  transmission: { name: 'Coded transmission', blurb: 'A puzzle for the whole squad, from anywhere. Not a safety alert.' },
  control: { name: 'Control zone', blurb: 'Stay checked in at one station for a set time. Rivals there stop the clock.' },
};

export type MatchStatus = 'lobby' | 'deploy' | 'live' | 'finale' | 'ended';
