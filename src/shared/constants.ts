export const ROLES = ['gunner', 'scout', 'decoder', 'medic'] as const;
export type Role = (typeof ROLES)[number];

/** The one role whose camera can shoot. Change it here and the rules, buttons and role cards all follow. */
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
const IDENTITIES: Record<Role, RoleInfo> = {
  gunner: {
    name: 'The Boss', category: 'Commander', line: 'Makes the call. Everyone moves.',
    duties: ['Give the squad its orders', 'Watch mission progress', 'Enter the final Core word'],
    abilities: ['Squad orders', 'Buy hints'],
  },
  scout: {
    name: 'The Stalker', category: 'Scout and intelligence', line: 'Knows what is happening before you do.',
    duties: ['Track rival squads', 'Find hidden missions', 'Lead the squad to its next target'],
    abilities: ['Rival pulse', 'Mission intel', 'Mark a target'],
  },
  decoder: {
    name: 'The Hacker', category: 'Puzzle specialist', line: 'The brain behind the operation.',
    duties: ['Crack encrypted messages', 'Open vaults', 'Piece together everyone’s clues'],
    abilities: ['Enter decoded messages', 'Lock override', 'Cipher keys'],
  },
  medic: {
    name: 'The Clutch', category: 'Support and recovery', line: 'Saves the squad when it all goes wrong.',
    duties: ['Watch the squad’s health', 'Run recovery missions', 'Manage medical supplies'],
    abilities: ['Heal', 'Revive', 'Recovery missions', 'Medkits'],
  },
};
export const ROLE_INFO: Record<Role, RoleInfo> = {
  ...IDENTITIES,
  [SHOOTER]: { ...IDENTITIES[SHOOTER], abilities: ['Camera shooter', ...IDENTITIES[SHOOTER].abilities] },
};

/** Quick calls The Boss can send to every phone in the squad. None of them asks anyone to hurry. */
export const ORDERS = ['regroup', 'hold', 'split', 'target', 'heal'] as const;
export type Order = (typeof ORDERS)[number];
export const ORDER_INFO: Record<Order, string> = {
  regroup: 'Regroup on me', hold: 'Hold your position', split: 'Split up and explore', target: 'Go to the marked target', heal: 'Get to The Clutch and heal up',
};

export const SQUAD_SIZE = 4;
export const MAX_SQUADS = 25;

export const ITEMS = ['medkit', 'ammo', 'shield', 'pulse', 'cipherkey'] as const;
export type ItemKind = (typeof ITEMS)[number];

export const ITEM_INFO: Record<ItemKind, { name: string; use: string; targeted: boolean; role?: Role }> = {
  medkit: { name: 'Medkit', use: 'Restores 25 HP to anyone in your squad at this station.', targeted: true, role: 'medic' },
  ammo: { name: 'Ammo pack', use: `Refills ${ROLE_INFO[SHOOTER].name} straight away.`, targeted: false },
  shield: { name: 'Shield cell', use: 'Absorbs the next 25 damage for one squad member.', targeted: true },
  pulse: { name: 'Pulse beacon', use: 'Recharges The Stalker’s pulse.', targeted: false, role: 'scout' },
  cipherkey: { name: 'Cipher key', use: 'Reveals one character of an open mission’s answer, for free.', targeted: false, role: 'decoder' },
};

export const MISSION_TYPES = ['vault', 'cipher', 'signal', 'timed', 'roles', 'relay', 'question'] as const;
export type MissionType = (typeof MISSION_TYPES)[number];

/** Who a mission is for: any one person, particular roles, or the whole squad together. */
export type MissionStyle = 'solo' | 'role' | 'squad';
export const MISSION_STYLE: Record<MissionStyle, string> = { solo: 'Anyone can do this', role: 'Specialist mission', squad: 'Whole squad' };

export const MISSION_INFO: Record<MissionType, { name: string; style: MissionStyle; blurb: string }> = {
  vault: { name: 'Team vault', style: 'squad', blurb: 'Each role holds one part of the code. Combine all four.' },
  cipher: { name: 'Encrypted message', style: 'role', blurb: 'The Hacker has the message, The Stalker has the key.' },
  signal: { name: 'Signal gap', style: 'squad', blurb: 'Each role hears one number. Work out what comes next.' },
  timed: { name: 'Switchboard', style: 'squad', blurb: 'Pass a number through all four roles before time runs out.' },
  roles: { name: 'Specialist tasks', style: 'role', blurb: 'Every role solves a different task of their own.' },
  relay: { name: 'Courier route', style: 'solo', blurb: 'Check in at a series of stations, in order.' },
  question: { name: 'Local knowledge', style: 'solo', blurb: 'A question written by the Game Master.' },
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

export type MatchStatus = 'lobby' | 'deploy' | 'live' | 'finale' | 'ended';
