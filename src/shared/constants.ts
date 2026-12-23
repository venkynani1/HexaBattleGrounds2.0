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

export const MISSION_TYPES = ['laser', 'circuit', 'lights', 'breaker', 'echo', 'cameras', 'lineup', 'display', 'relay', 'question'] as const;
export type MissionType = (typeof MISSION_TYPES)[number];

/** Who a mission is for: one person at a time, or the squad with everyone holding a part. */
export type MissionStyle = 'solo' | 'squad';
export const MISSION_STYLE: Record<MissionStyle, string> = { solo: 'First one to finish', squad: 'Whole squad' };

/** `limitSec` is the time a squad gets unless the Game Master sets another. 0 is no limit. */
export const MISSION_INFO: Record<MissionType, { name: string; style: MissionStyle; limitSec: number; blurb: string }> = {
  laser: { name: 'Laser vault', style: 'squad', limitSec: 300, blurb: 'Each of you sees some of the mirrors. Work out where the beams come out.' },
  circuit: { name: 'Power grid', style: 'solo', limitSec: 180, blurb: 'Turn the tiles until the whole grid has power.' },
  lights: { name: 'Blackout', style: 'solo', limitSec: 240, blurb: 'Every switch flips its neighbours too. Turn all the lamps off.' },
  breaker: { name: 'Code breaker', style: 'squad', limitSec: 300, blurb: 'A few tries, a lock that says how close you were, and one fact each.' },
  echo: { name: 'Echo chamber', style: 'squad', limitSec: 240, blurb: 'One rhythm, split over four phones. Put it back together.' },
  cameras: { name: 'Camera run', style: 'squad', limitSec: 300, blurb: 'Four cameras, one each. Find the way that none of them sees.' },
  lineup: { name: 'The line-up', style: 'squad', limitSec: 300, blurb: 'Four witnesses. Put the agents in the right order.' },
  display: { name: 'Broken display', style: 'squad', limitSec: 240, blurb: 'Each of you sees part of the code. Rebuild it.' },
  relay: { name: 'Courier route', style: 'solo', limitSec: 0, blurb: 'Check in at a series of stations, in order.' },
  question: { name: 'Local knowledge', style: 'solo', limitSec: 0, blurb: 'A question written by the Game Master.' },
};
export const LEVELS = ['Intermediate', 'Hard', 'Expert'] as const;

/** Campus files from before the new challenges. Each retired type opens as the new one closest to it. */
export const RETIRED_TYPES: Record<string, MissionType> = { vault: 'breaker', cipher: 'display', signal: 'echo', timed: 'circuit', roles: 'cameras' };

export const WORLD_EVENTS = ['double_points', 'blackout', 'field_hospital', 'broadcast', 'supply_drop'] as const;
export type WorldEventKind = (typeof WORLD_EVENTS)[number];

export const WORLD_EVENT_INFO: Record<WorldEventKind, { name: string; blurb: string }> = {
  double_points: { name: 'Double points', blurb: 'Station missions pay double while this lasts.' },
  blackout: { name: 'Signal blackout', blurb: 'The Stalker’s pulse is jammed.' },
  field_hospital: { name: 'Field hospital', blurb: 'The Clutch heals and revives twice as often.' },
  broadcast: { name: 'Open broadcast', blurb: 'One puzzle for every squad, from anywhere on campus.' },
  supply_drop: { name: 'Supply drop', blurb: 'The first squads to check in there collect it.' },
};

export type MatchStatus = 'lobby' | 'deploy' | 'live' | 'finale' | 'ended';
