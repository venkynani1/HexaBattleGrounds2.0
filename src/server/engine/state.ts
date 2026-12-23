import type { Board, Try } from '../../shared/boards.ts';
import type { Campus } from '../../shared/campus.ts';
import type { GameConfig } from '../../shared/config.ts';
import type { ItemKind, MatchStatus, Order, Role, WorldEventKind } from '../../shared/constants.ts';
import type { PlayerStats, Tone } from '../../shared/protocol.ts';

/** A generated puzzle. It stays on the server: only the parts a role may see are ever sent out. */
export interface Puzzle {
  shared: string;
  parts: Partial<Record<Role, string>>;
  answers: string[];
  /** The playing surface everyone sees, and what each role alone sees on it. */
  board?: Board;
  intel?: Partial<Record<Role, number[]>>;
  hints?: string[];
  submitRole: Role | null;
}

export interface SquadMission {
  status: 'active' | 'done' | 'failed';
  puzzle: Puzzle | null;
  startedAt: number;
  deadline: number | null;
  attempts: number;
  lockedUntil: number;
  retryAt: number | null;
  hint: string;
  hints?: number;
  /** Code breaker: every try so far. */
  tries?: Try[];
  progress: number;
}

export interface SquadCore {
  stage: 'breach' | 'sync' | 'decode' | 'captured';
  puzzle: Puzzle;
  attempts: number;
  lockedUntil: number;
  synced: Record<string, number>;
  hint?: string;
  hints?: number;
  place: number | null;
  award: number | null;
}

export interface Squad {
  id: string;
  name: string;
  code: string;
  score: number;
  knockouts: number;
  spawnId: string | null;
  visited: string[];
  items: Partial<Record<ItemKind, number>>;
  missions: Record<string, SquadMission>;
  core: SquadCore | null;
  pulse: { until: number; zones: { zoneId: string; count: number }[] } | null;
  broadcasts: Record<string, { solved: boolean; lockedUntil: number }>;
  /* Optional, because matches saved before these existed must still load. */
  number?: number;
  order?: { order: Order; text: string; by: string; at: number } | null;
  marked?: string | null;
  photo?: { id: string; by: string } | null;
  /** Earned by solving enough QR codes. Scanned by the Game Master at the Core. */
  pass?: { code: string; scanned: boolean } | null;
  /** Stations The Stalker has had a clue about. */
  clues?: string[];
  support?: { puzzle: { prompt: string; answer: string } | null; retryAt: number; readyAt: number };
}

export interface Player {
  id: string;
  squadId: string;
  name: string;
  role: Role;
  ready: boolean;
  online: boolean;
  offlineSince: number | null;
  hp: number;
  shield: number;
  ammo: number;
  nextShotAt: number;
  reloadUntil: number;
  skillAt: number;
  reviveAt: number;
  pulseAt: number;
  recoverAt: number | null;
  recovery: { prompt: string; answer: string; retryAt: number; used: boolean } | null;
  protectedUntil: number;
  presence: { stationId: string; until: number } | null;
  lastStationId: string | null;
  nextStationAt: number;
  deployed: boolean;
  badgeTag: string | null;
  badScans: number;
  scanLockedUntil: number;
  stats: PlayerStats;
  /* The live location game. Only the latest place is held, and it is wiped when the match ends. */
  sharing?: boolean;
  excused?: boolean;
  place?: Place | null;
  spot?: Spot | null;
  zoneHitAt?: number | null;
}

/** `slack` is how far off it may be, in map units. */
export interface Place { floorId: string; zoneId: string | null; x: number; y: number; at: number; gps: boolean; slack: number }

/** Metres east and south of the match's origin. `slack` is how far off it may be. */
export interface Spot { x: number; y: number; at: number; gps: boolean; slack: number }

export interface Timeline {
  liveAt: number;
  rings: { number: number; at: number; warned: boolean; closed: boolean }[];
  finaleAt: number;
  endAt: number;
}

export interface MatchState {
  id: string;
  code: string;
  status: MatchStatus;
  config: GameConfig;
  /** Signs live badges. Never leaves the server. */
  secret: string;
  startedWall: number | null;
  /** Wall-clock time spent paused so far. */
  pausedTotal: number;
  pausedWall: number | null;
  emergency: boolean;
  pauseMessage: string;
  timeline: Timeline | null;
  squads: Record<string, Squad>;
  players: Record<string, Player>;
  /** Stations the host has shut during the match. */
  shutStations: string[];
  events: { id: string; kind: WorldEventKind; until: number; puzzle?: { prompt: string; answer: string } }[];
  nextEventAt: number;
  drops: { id: string; stationId: string; until: number; left: number; claimedBy: string[] }[];
  captures: number;
  /** When the final challenge opened, in the live location game. */
  challengeAt?: number | null;
  /** What the radar measures from, and where scans have shown the stations to be. Both are wiped at the end. */
  origin?: { lat: number; lng: number } | null;
  learned?: Record<string, { x: number; y: number; n: number }>;
  knockoutLog: Record<string, number>;
  hazards: { id: string; at: number; playerId: string; player: string; station: string | null; message: string; cleared: boolean }[];
}

/** What the engine needs from the database. Frozen when the match starts. */
export interface MatchContent {
  campus: Campus;
  /** Station id to the secret code printed in its QR. */
  stationCodes: Record<string, string>;
  /** Printed badge code to its visible number. */
  badgeTags: Record<string, number>;
}

export interface GameEvent {
  type: string;
  text: string;
  tone: Tone;
  to: { all: true } | { squadId: string } | { playerId: string } | { host: true };
  at: number;
  data?: Record<string, unknown>;
}

export class GameError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'GameError';
    this.code = code;
  }
}

export function must(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new GameError(code, message);
}
