import type { Board, Try } from './boards.ts';
import { z } from 'zod';
import type { Building, Point } from './campus.ts';
import { ITEMS, ORDERS, ROLES, SPECIALS, WORLD_EVENTS } from './constants.ts';
import type { ItemKind, MatchStatus, MissionType, Role, SpecialKind, WorldEventKind } from './constants.ts';
import type { GameConfig } from './config.ts';
import type { PassPlan } from './plan.ts';

/* ---------- Player input ---------- */

export const NameSchema = z
  .string()
  .trim()
  .min(2, 'Use at least 2 characters')
  .max(20, 'Use at most 20 characters')
  .regex(/^[\p{L}\p{M}\p{N} _.'-]+$/u, 'Use letters, numbers, spaces and . _ \' -');

export const JoinSchema = z.object({
  matchCode: z.string().trim().toUpperCase().length(6, 'Match codes have 6 characters'),
  name: NameSchema,
  role: z.enum(ROLES),
  squad: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('create'), name: NameSchema }),
    z.object({ mode: z.literal('join'), code: z.string().trim().toUpperCase().length(6, 'Squad codes have 6 characters') }),
  ]),
});
export type JoinInput = z.infer<typeof JoinSchema>;

const code = z.string().trim().min(4).max(80);
const id = z.string().min(1).max(64);

const PositionSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyM: z.number().nonnegative() });
export type Position = z.infer<typeof PositionSchema>;

export const PlayerCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), ready: z.boolean() }),
  z.object({ type: z.literal('role'), role: z.enum(ROLES) }),
  z.object({ type: z.literal('leave') }),
  z.object({ type: z.literal('scan'), code, position: PositionSchema.optional() }),
  /**
   * Without a position, this gives or withdraws permission. A position never gives permission: it only counts under the
   * one it was sent with, so one that arrives late cannot bring back a place that was withdrawn.
   */
  z.object({ type: z.literal('locate'), on: z.boolean(), position: PositionSchema.optional(), consent: z.number().int().min(0).optional() }),
  /** What the equipment check found. The camera itself is off again by the time this is sent. */
  z.object({ type: z.literal('check'), camera: z.enum(['ok', 'denied', 'none']) }),
  /** Says that this person has seen the emergency stop. */
  z.object({ type: z.literal('ack') }),
  /** Whether rivals may aim at this player. */
  z.object({ type: z.literal('target'), on: z.boolean() }),
  z.object({ type: z.literal('help'), targetId: id }),
  z.object({ type: z.literal('catchup.start') }),
  z.object({ type: z.literal('side.start') }),
  z.object({ type: z.literal('event.start'), eventId: id }),
  z.object({ type: z.literal('event.confirm'), eventId: id }),
  z.object({ type: z.literal('event.answer'), eventId: id, answer: z.string().trim().min(1).max(80) }),
  z.object({ type: z.literal('event.hint'), eventId: id }),
  z.object({ type: z.literal('bindBadge'), code }),
  z.object({ type: z.literal('badge') }),
  z.object({ type: z.literal('mission.start'), missionId: id }),
  z.object({ type: z.literal('mission.submit'), missionId: id, answer: z.string().trim().min(1).max(100) }),
  /** `at` is the match clock when the trigger was pressed. A shot that was held up on the way is refused. */
  z.object({ type: z.literal('fire'), badge: code.optional(), at: z.number().optional() }),
  z.object({ type: z.literal('reload') }),
  z.object({ type: z.literal('heal'), targetId: id }),
  z.object({ type: z.literal('revive'), targetId: id }),
  z.object({ type: z.literal('recover'), answer: z.string().trim().min(1).max(20) }),
  z.object({ type: z.literal('pulse') }),
  z.object({ type: z.literal('item'), item: z.enum(ITEMS), targetId: id.optional(), missionId: id.optional() }),
  z.object({ type: z.literal('order'), order: z.enum(ORDERS) }),
  z.object({ type: z.literal('mark'), stationId: id.nullable() }),
  /** Without a mission id, this is about the Shadow Core. */
  z.object({ type: z.literal('hint'), missionId: id.optional() }),
  z.object({ type: z.literal('override') }),
  z.object({ type: z.literal('support.start') }),
  z.object({ type: z.literal('support.submit'), answer: z.string().trim().min(1).max(60) }),
  z.object({ type: z.literal('drop.claim'), dropId: id }),
  z.object({ type: z.literal('broadcast'), answer: z.string().trim().min(1).max(60) }),
  z.object({ type: z.literal('core.submit'), answer: z.string().trim().min(1).max(100) }),
  z.object({ type: z.literal('core.sync') }),
  z.object({ type: z.literal('hazard'), message: z.string().trim().min(3).max(200) }),
]);
export type PlayerCommand = z.infer<typeof PlayerCommandSchema>;

export const PlanEventSchema = z.object({
  kind: z.enum(SPECIALS), startsInSec: z.number().int().min(0).max(5400), lengthSec: z.number().int().min(60).max(3600).optional(),
  points: z.number().int().min(0).max(1000).optional(), stationId: id.optional(), squadIds: z.array(id).max(40).optional(), winners: z.number().int().min(1).max(40).optional(),
  text: z.string().trim().max(200).optional(), hint: z.string().trim().max(200).optional(), answer: z.string().trim().max(40).optional(),
});
export type PlanEvent = z.infer<typeof PlanEventSchema>;

export const HostCommandSchema = z.discriminatedUnion('type', [
  /** With a reason, a full match starts although some phones are not ready. */
  z.object({ type: z.literal('start'), override: z.string().trim().min(5).max(200).optional() }),
  z.object({ type: z.literal('allowTyping'), playerId: id, allowed: z.boolean() }),
  PlanEventSchema.extend({ type: z.literal('event.plan') }),
  z.object({ type: z.literal('event.cancel'), eventId: id }),
  z.object({ type: z.literal('event.review'), photoId: id, approve: z.boolean(), reason: z.string().trim().max(120).default('') }),
  z.object({ type: z.literal('quiet'), zoneId: id.nullable(), startsInSec: z.number().int().min(0).max(5400), lengthSec: z.number().int().min(30).max(5400) }),
  z.object({ type: z.literal('quiet.end'), quietId: id }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('emergency'), message: z.string().trim().max(200).default('') }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('end') }),
  z.object({ type: z.literal('skipDeployment') }),
  z.object({ type: z.literal('startFinale') }),
  z.object({ type: z.literal('scanPass'), code }),
  z.object({ type: z.literal('givePass'), squadId: id, reason: z.string().trim().min(3).max(120) }),
  z.object({ type: z.literal('startChallenge') }),
  z.object({ type: z.literal('excuseLocation'), playerId: id, excused: z.boolean() }),
  z.object({ type: z.literal('triggerEvent'), kind: z.enum(WORLD_EVENTS), checkpointId: id.optional() }),
  z.object({ type: z.literal('setCheckpoint'), checkpointId: id, enabled: z.boolean() }),
  z.object({ type: z.literal('announce'), message: z.string().trim().min(1).max(200) }),
  z.object({ type: z.literal('kick'), playerId: id }),
  z.object({ type: z.literal('movePlayer'), playerId: id, squadId: id, role: z.enum(ROLES) }),
  z.object({ type: z.literal('adjustScore'), squadId: id, points: z.number().int().min(-1000).max(1000), reason: z.string().trim().min(3).max(100) }),
  z.object({ type: z.literal('restorePlayer'), playerId: id }),
  z.object({ type: z.literal('releaseBadge'), playerId: id }),
  z.object({ type: z.literal('clearHazard'), hazardId: id }),
  z.object({ type: z.literal('config'), config: z.unknown() }),
]);
export type HostCommand = z.infer<typeof HostCommandSchema>;

/* ---------- Server replies ---------- */

export type Ack<T = unknown> = { ok: true; data: T } | { ok: false; code: string; message: string };

export interface FireResult { hit: boolean; reason: string; targetName?: string; damage?: number; targetHp?: number; knockedOut?: boolean; ammo: number }
export interface BadgeResult { token: string; expiresInMs: number }
export interface NoteResult { note: string }

export type Tone = 'info' | 'good' | 'bad' | 'warn';
export interface Notice { id: number; at: number; text: string; tone: Tone; kind: string }

/* ---------- Views: all times are match-clock milliseconds ---------- */

export interface ClockView { now: number; paused: boolean; emergency: boolean; pauseMessage: string }

export interface BoardRow { squadId: string; name: string; score: number; players: number; knockouts: number; core: number | null; rank: number }

/** The parts of the map that stay the same during a match. Sent once per connection, and again if the campus changes. */
export interface CampusView {
  name: string; sample: boolean; buildings: Building[];
  stations: { id: string; label: string; zoneId: string; position: Point; core: boolean; geo: boolean }[];
}

/** Where someone was last known to be. `at` is on the match clock, so that phones can show how old it is. */
export interface PlaceView { floorId: string; x: number; y: number; at: number; gps: boolean }

/** A spot on the players' map, in metres east and south of the middle of the site. */
export interface SpotView { x: number; y: number; at: number; gps: boolean }

/** One player on everyone's map. Sent on its own, and only when it changes. `qr` is their last scan. */
export interface PersonRow { id: string; name: string; squadId: string; squad: number; down: boolean; spot: SpotView | null; qr: { number: number; at: number } | null }

/** After the first full list, only what changed about somebody is sent. With a hundred players that is most of the data. */
export type PersonPatch = Partial<PersonRow> & { id: string; gone?: true };

/** The list after an update. `all` starts it again. */
export function mergePeople(old: Record<string, PersonRow>, rows: PersonPatch[], all: boolean): Record<string, PersonRow> {
  const next = all ? {} : { ...old };
  for (const { gone, ...row } of rows) {
    if (gone) delete next[row.id];
    else if (next[row.id] || row.name !== undefined) next[row.id] = { ...next[row.id], ...row } as PersonRow;
  }
  return next;
}

/** The safe circle on the players' map, in metres. */
export interface RadarCircle { x: number; y: number; r: number; next: { r: number; at: number } | null }

/** The safe circle on the Core's map, in map units where the map is 1000 high. */
export interface CircleView { floorId: string; x: number; y: number; r: number; next: { r: number; at: number } | null }

export interface StationView {
  id: string; open: boolean; visited: boolean; spawn: boolean;
  /** Mission titles, known once the squad has been there, or if the player is The Stalker. */
  missions: { title: string; type: MissionType; points: number; done: boolean }[] | null;
  drop: boolean;
  /** Going by recent scans, as many people are there as fit. */
  full: boolean;
  /** What the squad knows about a station it has found. Only in the live location game, which has no floor plan. */
  spot?: { number: number; label: string; where: string; landmark: string; approach: string };
}

export interface ZoneStateView { open: boolean; closesAt: number | null }

/** What one player may see of a running puzzle. `intel` is read together with the board. */
export interface PuzzleView { shared: string; board: Board | null; parts: { role: Role; text: string; intel: number[] }[] }

export interface MissionView extends PuzzleView {
  id: string; type: MissionType; title: string; brief: string; points: number; minPresent: number;
  difficulty: number; timeLimitSec: number; status: 'available' | 'active' | 'done' | 'failed';
  deadline: number | null; lockedUntil: number;
  /** The end of the wait after the last challenge here. */
  retryAt: number | null;
  /** Which one it is of all the challenges at its station. */
  nth: number; total: number;
  hint: string;
  /** How many more characters of the answer a hint could reveal. */
  hintsLeft: number;
  submitRole: Role | null; /** This player is checked in where the mission is. */
  here: boolean; canSubmit: boolean;
  /** Code breaker: every try so far. */
  tries: Try[];
  /** Why it cannot start now although the squad is there, in words for the player. */
  blocked: string | null;
  /** When the station closes, if that is before the finale. */
  closesAt: number | null;
  route: { label: string; done: boolean }[];
}

export interface ClueView { stationId: string; number: number; where: string; text: string; missions: { title: string; points: number }[] }

export interface MemberView {
  id: string; name: string; role: Role; hp: number; shield: number; ready: boolean; online: boolean;
  recoverAt: number | null; station: string | null; here: boolean; deployed: boolean; spot: SpotView | null; qr: number | null;
  /** Who is helping this player up. */
  helpers: string[]; canHelp: boolean;
}

/** Something about one phone that is not in order, what to do about it, and what happens if the match starts anyway. */
export interface ReadyIssue { key: 'offline' | 'location' | 'scanner' | 'shooter' | 'ready'; text: string; fix: string; fallback: string }

export interface CapacityPlan {
  squads: number; people: number; squadsPerWave: number; wavesNeeded: number; waves: number;
  spawns: { id: string; label: string; capacity: number; zoneCapacity: number | null }[]; problems: string[]; warnings: string[];
}

/** One squad's way to the pass. `impossible` is arithmetic, `risk` is an estimate of time. */
export interface OutlookView { state: 'none' | 'passed' | 'ok' | 'risk' | 'impossible'; needed: number; solved: number; credits: number; remaining: number; likely: number }

export interface SpecialView {
  id: string; kind: SpecialKind; name: string; running: boolean; startsAt: number; until: number; points: number;
  /** Empty until it starts. */
  text: string; hint: string | null; hintCost: number | null; won: boolean; forUs: boolean;
  sync: { confirmed: string[]; needed: number } | null;
  hold: { station: string; heldMs: number; needMs: number; contested: boolean; holding: boolean } | null;
  photo: { status: 'none' | 'pending' | 'approved' | 'rejected'; seq: number | null; reason: string; canType: boolean; lockedUntil: number } | null;
  started: boolean;
}

export interface PlayerView {
  match: {
    id: string; code: string; status: MatchStatus; config: GameConfig; campusName: string; sampleCampus: boolean;
    liveAt: number; finaleAt: number; endAt: number; nextRing: { number: number; at: number; warned: boolean } | null; ringsClosed: number;
    /** When the final challenge starts by itself, and when it did start. */
    challengeDue: number | null; challengeAt: number | null;
    /** Squads with a pass that nobody has scanned yet. */
    waiting: number;
  };
  clock: ClockView;
  me: {
    id: string; name: string; role: Role; hp: number; shield: number; ready: boolean;
    ammo: number; nextShotAt: number; reloadUntil: number; skillAt: number; reviveAt: number; pulseAt: number;
    recoverAt: number | null; recovery: { prompt: string; retryAt: number; used: boolean } | null;
    protectedUntil: number; presence: { stationId: string; zoneId: string; label: string; until: number; combat: boolean; full: boolean; quietUntil: number | null } | null;
    /** Whether the server has heard that this phone shares its location, and whether it has to. */
    sharing: boolean; mustShare: boolean;
    /** Sent along with every position. See `locate`. */
    consent: number;
    /** What still keeps this phone from being ready for a full match. */
    issues: ReadyIssue[];
    camera: 'ok' | 'denied' | 'none' | null; typed: boolean; noTarget: boolean; acked: boolean;
    /** Set while outside the zone: when the next loss of health comes. */
    zoneHitAt: number | null;
    nextStationAt: number; badgeNumber: number | null; exposed: boolean;
    stats: PlayerStats;
  };
  squad: {
    id: string; number: number; name: string; code: string; score: number; members: MemberView[]; items: { kind: ItemKind; count: number }[]; spawnId: string | null;
    /** Roles that nobody can play right now. The others stand in for them where the rules allow it. */
    absent: Role[];
    order: { text: string; by: string; at: number } | null;
    marked: string | null;
    photo: { id: string; by: string } | null;
    canPhoto: boolean;
    /** Progress towards the pass, and the pass itself once earned. */
    pass: { solved: number; needed: number; credits: number; code: string | null; scanned: boolean } | null;
    outlook: OutlookView | null;
    /** Catch-ups this squad may do now, and when the next one can start. */
    catchUp: { left: number; readyAt: number; running: boolean } | null;
    side: { readyAt: number; running: boolean } | null;
    /** When this squad may walk to its spawn, and by when it should be there. */
    wave: { number: number; of: number; from: number; until: number } | null;
    /** Where this squad checks in at the Core. */
    corePoint: string | null;
    clues: ClueView[];
    /** How many open QR codes the squad has yet to find. */
    unfound: number;
  };
  /** The Boss's overview of the whole operation. */
  progress: { done: number; active: number; failed: number; visited: number; openStations: number } | null;
  /** The Clutch's recovery mission. */
  support: { prompt: string | null; retryAt: number; readyAt: number } | null;
  stations: StationView[];
  zones: Record<string, ZoneStateView>;
  circle: RadarCircle | null;
  /** The QR codes that close when the zone shrinks next, once that has been announced. */
  closing: number[];
  missions: MissionView[];
  /** The squad's progress through the challenges at the station where this player is checked in. */
  series: { done: number; total: number; readyAt: number } | null;
  events: { id: string; kind: WorldEventKind; until: number; text: string; broadcast?: { prompt: string; solved: boolean; lockedUntil: number } }[];
  drops: { id: string; stationId: string; label: string; until: number; left: number; claimed: boolean }[];
  specials: SpecialView[];
  pulse: { until: number; zones: { zoneId: string; count: number }[] } | null;
  signals: number | null;
  core: (PuzzleView & {
    stage: 'breach' | 'sync' | 'decode' | 'captured'; here: boolean; stationLabels: string[]; present: number; needed: number;
    hint: string; hintsLeft: number; submitRole: Role | null; canSubmit: boolean; lockedUntil: number; synced: string[]; syncUntil: number | null; place: number | null; award: number | null;
  }) | null;
}

export interface PlayerStats { shots: number; hits: number; knockouts: number; downs: number; healed: number; revives: number; missions: number; stations: number }

export interface HostPlayerView {
  id: string; name: string; role: Role; squadId: string; hp: number; ammo: number; online: boolean; ready: boolean;
  station: string | null; stationId: string | null; presenceUntil: number | null; recoverAt: number | null; badgeNumber: number | null; stats: PlayerStats;
  sharing: boolean; excused: boolean; outside: boolean; place: PlaceView | null;
  issues: ReadyIssue[]; camera: 'ok' | 'denied' | 'none' | null; typed: boolean; noTarget: boolean;
  /** Wall-clock time of the last sign of life, and of the last scan on the match clock. */
  seenAt: number | null; scannedAt: number | null;
  /** Whether they have confirmed the emergency stop that is on now. */
  acked: boolean;
}

export interface TallyView { id: string; title: string; started: number; solved: number; timeout: number; jammed: number; cancelled: number; wrong: number; hints: number; averageMs: number | null }

export interface HostSpecialView {
  id: string; kind: SpecialKind; name: string; status: 'planned' | 'running' | 'ended' | 'cancelled'; startsAt: number; until: number; points: number;
  station: string | null; text: string; answer: string | null; squads: string[] | null; winners: { squad: string; points: number }[]; contested: boolean; holding: { squad: string; heldMs: number }[];
  photos: { id: string; kind: 'photo' | 'text'; text: string; squadId: string; squad: string; by: string; seq: number; at: number; status: 'pending' | 'approved' | 'rejected'; reason: string; won: boolean }[];
}
export interface HostView {
  match: PlayerView['match'];
  clock: ClockView;
  board: BoardRow[];
  squads: { id: string; number: number; name: string; code: string; score: number; items: number; spawn: string | null; missionsDone: number; coreStage: string; photo: string | null; solved: number; pass: 'none' | 'earned' | 'scanned';
    passSource: 'earned' | 'catchup' | 'host' | null; passReason: string; outlook: OutlookView; wave: number; corePoint: string | null;
    active: { title: string; station: string; startedAt: number; deadline: number | null; attempts: number }[]; coreSynced: number }[];
  players: HostPlayerView[];
  stations: { id: string; number: number; label: string; zoneId: string; enabled: boolean; open: boolean; players: number; capacity: number; full: boolean; closesAt: number | null; running: string[] }[];
  /** Zones with a limit of their own. */
  crowds: { id: string; name: string; players: number; capacity: number }[];
  zones: Record<string, ZoneStateView>;
  circle: CircleView | null;
  hazards: { id: string; at: number; player: string; station: string | null; message: string; cleared: boolean }[];
  events: { id: string; kind: WorldEventKind; until: number }[];
  drops: { id: string; label: string; until: number; left: number }[];
  /** Whether the game knows where the middle of the safe circle is. */
  centred: boolean;
  problems: string[];
  /** What the Game Master may start in spite of, with a reason. */
  unready: number;
  plan: PassPlan; capacity: CapacityPlan;
  specials: HostSpecialView[];
  quiet: { id: string; zone: string | null; from: number; until: number }[];
  tally: TallyView[];
  /** The server's own time, for the ages of wall-clock times. */
  wall: number;
}

/** What would change if a draft or an earlier version became the current campus. */
export interface CampusReport {
  stations: number; open: number; missions: number; waiting: number; restricted: number;
  /** No match can start with these, no full match can start with `review`, and `warnings` only say what may go wrong. */
  problems: string[]; review: string[]; warnings: string[];
  added: string[]; removed: string[]; postersKept: number; renumbered: string[];
}

export interface FeedEntry { seq: number; at: number; type: string; text: string }

export interface MatchResults {
  matchId: string; code: string; endedAt: string; durationMin: number; practice: boolean; campusName: string;
  board: BoardRow[]; players: { name: string; role: Role; squad: string; stats: PlayerStats }[];
}
