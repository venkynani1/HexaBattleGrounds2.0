export const ROLES = ['gunner', 'scout', 'decoder', 'medic'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_INFO: Record<Role, { name: string; blurb: string }> = {
  gunner: { name: 'Gunner', blurb: 'The only one who can fire. Lock on to a target badge and shoot.' },
  scout: { name: 'Scout', blurb: 'Sees what each station holds and pulses for rival signals.' },
  decoder: { name: 'Decoder', blurb: 'Reads encrypted traffic and enters the squad’s answers.' },
  medic: { name: 'Medic', blurb: 'Heals teammates and brings them back into play.' },
};

export const SQUAD_SIZE = 4;
export const MAX_SQUADS = 25;

export const ITEMS = ['medkit', 'ammo', 'shield', 'pulse', 'cipherkey'] as const;
export type ItemKind = (typeof ITEMS)[number];

export const ITEM_INFO: Record<ItemKind, { name: string; use: string; targeted: boolean; role?: Role }> = {
  medkit: { name: 'Medkit', use: 'Restores 25 HP to anyone in your squad at this station.', targeted: true },
  ammo: { name: 'Ammo pack', use: 'Refills your Gunner straight away.', targeted: false },
  shield: { name: 'Shield cell', use: 'Absorbs the next 25 damage for one squad member.', targeted: true },
  pulse: { name: 'Pulse beacon', use: 'Recharges the Scout’s pulse.', targeted: false, role: 'scout' },
  cipherkey: { name: 'Cipher key', use: 'Reveals the first character of an open mission’s answer.', targeted: false, role: 'decoder' },
};

export const MISSION_TYPES = ['vault', 'cipher', 'signal', 'timed', 'roles', 'relay', 'question'] as const;
export type MissionType = (typeof MISSION_TYPES)[number];

export const MISSION_INFO: Record<MissionType, { name: string; blurb: string }> = {
  vault: { name: 'Team vault', blurb: 'Each role holds one part of the code. Combine all four.' },
  cipher: { name: 'Encrypted message', blurb: 'The Decoder has the message, the Scout has the key.' },
  signal: { name: 'Signal gap', blurb: 'Each role hears one number. Work out what comes next.' },
  timed: { name: 'Switchboard', blurb: 'Pass a number through all four roles before time runs out.' },
  roles: { name: 'Specialist tasks', blurb: 'Every role solves a different task of their own.' },
  relay: { name: 'Courier route', blurb: 'Check in at a series of stations, in order.' },
  question: { name: 'Local knowledge', blurb: 'A question written by the Game Master.' },
};

export const WORLD_EVENTS = ['double_points', 'blackout', 'field_hospital', 'broadcast', 'supply_drop'] as const;
export type WorldEventKind = (typeof WORLD_EVENTS)[number];

export const WORLD_EVENT_INFO: Record<WorldEventKind, { name: string; blurb: string }> = {
  double_points: { name: 'Double points', blurb: 'Station missions pay double while this lasts.' },
  blackout: { name: 'Signal blackout', blurb: 'Scout pulses are jammed.' },
  field_hospital: { name: 'Field hospital', blurb: 'Medic cooldowns are halved.' },
  broadcast: { name: 'Open broadcast', blurb: 'One puzzle for every squad, from anywhere on campus.' },
  supply_drop: { name: 'Supply drop', blurb: 'The first squads to check in there collect it.' },
};

export type MatchStatus = 'lobby' | 'deploy' | 'live' | 'finale' | 'ended';
