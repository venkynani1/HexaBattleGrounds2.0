import { z } from 'zod';
import { MISSION_TYPES, RETIRED_TYPES } from './constants.ts';

const id = z.string().regex(/^[a-z0-9-]{3,40}$/);
const label = (max: number) => z.string().trim().min(1).max(max);
/** Floor coordinates run from 0 to 1000 on both axes, whatever the size of the plan image. */
const coord = z.number().min(0).max(1000);
const PointSchema = z.object({ x: coord, y: coord });
export type Point = z.infer<typeof PointSchema>;

export const ZONE_KINDS = ['play', 'restricted'] as const;

/** Why an area is out of play. Shown to the Game Master, never to players. */
export const RESTRICTIONS = ['office', 'stairs', 'lift', 'exit', 'parking', 'road', 'construction', 'other'] as const;

/** How many people fit. Left out, a station follows the rules of the match and a zone has no limit of its own. */
const capacity = z.number().int().min(1).max(2000).optional();

export const ZoneSchema = z.object({
  id,
  name: label(40),
  kind: z.enum(ZONE_KINDS),
  polygon: z.array(PointSchema).min(3).max(40),
  /** Combat can be switched off for quiet areas that still host missions. */
  combat: z.boolean(),
  spawn: z.boolean(),
  core: z.boolean(),
  /** Which contraction closes this zone: 1 closes first. 0 stays open until the finale. */
  closesAtRing: z.number().int().min(0).max(4),
  capacity,
  restriction: z.enum(RESTRICTIONS).optional(),
  /** False while a known place still waits for the organiser's approval. Campuses from before have no such step. */
  approved: z.boolean().optional(),
});
export type Zone = z.infer<typeof ZoneSchema>;

export const CheckpointSchema = z.object({
  id,
  zoneId: id,
  label: label(40),
  position: PointSchema,
  enabled: z.boolean(),
  /** Hands out one random item to each squad the first time it checks in. */
  loot: z.boolean(),
  /** Optional outdoor cross-check. Never used indoors, and never required of a player. */
  geo: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      radiusM: z.number().int().min(25).max(1000),
    })
    .nullable(),
  /** The number on the poster, which is all that players are told before they find it. */
  number: z.number().int().min(1).max(999).optional(),
  /** What The Stalker learns about where it is. */
  clue: z.string().trim().max(120).optional(),
  capacity,
  /** Something nearby that everybody knows, and the step-free way to get there. For the Game Master, and for squads that have found the station. */
  landmark: z.string().trim().max(80).optional(),
  approach: z.string().trim().max(200).optional(),
  approved: z.boolean().optional(),
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

export const FloorSchema = z.object({
  id,
  name: label(40),
  /** Width divided by height, so that the plan keeps its proportions. */
  aspect: z.number().min(0.2).max(5),
  hasPlan: z.boolean(),
  zones: z.array(ZoneSchema).max(60),
});
export type Floor = z.infer<typeof FloorSchema>;

export const BuildingSchema = z.object({
  id,
  name: label(40),
  code: z.string().trim().regex(/^[A-Z0-9]{1,3}$/, 'Use 1 to 3 capital letters or digits'),
  outdoor: z.boolean(),
  floors: z.array(FloorSchema).min(1).max(30),
});
export type Building = z.infer<typeof BuildingSchema>;

export const MissionSchema = z.object({
  id,
  checkpointId: id,
  type: z.preprocess((t) => (typeof t === 'string' ? (RETIRED_TYPES[t] ?? t) : t), z.enum(MISSION_TYPES)),
  title: label(60),
  brief: z.string().trim().max(300),
  points: z.number().int().min(0).max(1000),
  minPresent: z.number().int().min(1).max(4),
  /** 0 means the challenge's own limit. */
  timeLimitSec: z.number().int().min(0).max(1800),
  difficulty: z.number().int().min(1).max(3),
  enabled: z.boolean(),
  /** Written by the Game Master, for 'question' missions. */
  question: z.string().trim().max(400).default(''),
  answers: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  /** Stations to visit in order, for 'relay' missions. */
  route: z.array(id).max(6).default([]),
});
export type MissionDef = z.infer<typeof MissionSchema>;

/** What the organiser has to confirm on site before a real match may use a draft campus. */
export const REVIEW_ITEMS = ['zones', 'stations', 'paths', 'capacity', 'core'] as const;
export type ReviewItem = (typeof REVIEW_ITEMS)[number];
export const REVIEW_INFO: Record<ReviewItem, string> = {
  zones: 'Every play zone is a permitted pedestrian area, and every restricted area is marked',
  stations: 'Someone has stood at every enabled station and seen that players can stop there safely',
  paths: 'Every walking route between enabled stations is allowed, open and step-free where needed',
  capacity: 'The number of people allowed at each station and in each shared zone has been measured',
  core: 'The Core has room for every squad that could qualify, and its position is right',
};

export const CampusSchema = z
  .object({
    name: label(60),
    /** True only for the bundled example, so that it can never pass for the real site. */
    sample: z.boolean().default(false),
    /** Only draft campuses have this. Until every item is confirmed, they are for practice only. */
    review: z.object({ zones: z.boolean(), stations: z.boolean(), paths: z.boolean(), capacity: z.boolean(), core: z.boolean() }).optional(),
    buildings: z.array(BuildingSchema).max(20),
    checkpoints: z.array(CheckpointSchema).max(150),
    missions: z.array(MissionSchema).max(400),
  })
  .superRefine((c, ctx) => {
    const fail = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path });
    const seen = new Set<string>();
    const unique = (value: string, path: (string | number)[]) => {
      if (seen.has(value)) fail(`The id ${value} is used twice`, path);
      seen.add(value);
    };
    const zones = new Map<string, Zone>();
    c.buildings.forEach((b, bi) => {
      unique(b.id, ['buildings', bi]);
      b.floors.forEach((f, fi) => {
        unique(f.id, ['buildings', bi, 'floors', fi]);
        f.zones.forEach((zone, zi) => {
          unique(zone.id, ['buildings', bi, 'floors', fi, 'zones', zi]);
          zones.set(zone.id, zone);
          if (zone.kind === 'restricted' && (zone.spawn || zone.core || zone.combat)) {
            fail(`${zone.name} is restricted, so it cannot host play`, ['buildings', bi, 'floors', fi, 'zones', zi]);
          }
        });
      });
    });
    c.checkpoints.forEach((cp, i) => {
      unique(cp.id, ['checkpoints', i]);
      const zone = zones.get(cp.zoneId);
      if (!zone) fail(`${cp.label} is not in a zone`, ['checkpoints', i]);
      else if (zone.kind === 'restricted') fail(`${cp.label} is inside the restricted area ${zone.name}`, ['checkpoints', i]);
    });
    const numbers = new Set<number>();
    c.checkpoints.forEach((cp, i) => {
      if (cp.number === undefined) return;
      if (numbers.has(cp.number)) fail(`Two stations have the number ${cp.number}`, ['checkpoints', i, 'number']);
      numbers.add(cp.number);
    });
    const stations = new Set(c.checkpoints.map((cp) => cp.id));
    c.missions.forEach((m, i) => {
      unique(m.id, ['missions', i]);
      if (!stations.has(m.checkpointId)) fail(`${m.title} is not attached to a station`, ['missions', i]);
      if (m.type === 'question' && (!m.question || m.answers.length === 0)) fail(`${m.title} needs a question and an answer`, ['missions', i]);
      if (m.type === 'relay' && (m.route.length < 2 || m.route.some((r) => !stations.has(r)))) {
        fail(`${m.title} needs a route of at least two stations`, ['missions', i]);
      }
    });
  });
export type Campus = z.infer<typeof CampusSchema>;

export const emptyCampus = (): Campus => ({ name: 'My campus', sample: false, buildings: [], checkpoints: [], missions: [] });

export interface ZoneRef { zone: Zone; floor: Floor; building: Building }

export function allZones(campus: Campus): ZoneRef[] {
  return campus.buildings.flatMap((building) => building.floors.flatMap((floor) => floor.zones.map((zone) => ({ zone, floor, building }))));
}

/** Every station's number. Stations without one take the lowest numbers that are free, in the order they were added. */
export function stationNumbers(campus: Campus): Map<string, number> {
  const taken = new Set(campus.checkpoints.flatMap((c) => c.number ?? []));
  let next = 1;
  return new Map(campus.checkpoints.map((c) => {
    if (c.number !== undefined) return [c.id, c.number];
    while (taken.has(next)) next += 1;
    taken.add(next);
    return [c.id, next];
  }));
}

/** Known places are not automatically places to play. Both the station and its zone must have been approved. */
export const inPlay = (c: Checkpoint, zone: Zone | undefined): boolean => zone?.kind === 'play' && zone.approved !== false && c.approved !== false;

/** What a draft campus still needs before a real match. */
export const reviewProblems = (campus: Campus): string[] => {
  const { review } = campus;
  if (!review) return [];
  const problems = REVIEW_ITEMS.filter((item) => !review[item]).map((item) => `Not confirmed on site yet: ${REVIEW_INFO[item]}.`);
  const zones = new Map(allZones(campus).map((z) => [z.zone.id, z.zone]));
  const waiting = campus.checkpoints.filter((c) => c.enabled && !inPlay(c, zones.get(c.zoneId)));
  if (waiting.length) problems.push(`Switched on but not approved for play: ${waiting.map((c) => c.label).join(', ')}.`);
  return problems;
};

/** Everything that would stop a match from working on this campus, in plain words. */
export function campusProblems(campus: Campus, rings: number): string[] {
  const zones = new Map(allZones(campus).map((z) => [z.zone.id, z.zone]));
  const open = campus.checkpoints.filter((c) => c.enabled && inPlay(c, zones.get(c.zoneId)));
  const inZone = (test: (z: Zone) => boolean) => open.filter((c) => test(zones.get(c.zoneId)!));
  const problems: string[] = [];
  if (open.length < 2) problems.push('Add at least two open stations.');
  if (inZone((z) => z.spawn).length === 0) problems.push('Mark at least one zone with a station as a spawn zone.');
  const core = inZone((z) => z.core);
  if (core.length === 0) problems.push('Mark one zone with a station as the Shadow Core.');
  if (core.some((c) => { const r = zones.get(c.zoneId)!.closesAtRing; return r > 0 && r <= rings; })) {
    problems.push('The Shadow Core zone must not close before the finale. Set its ring to 0.');
  }
  return problems;
}

export function pointInPolygon(p: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function centroid(polygon: Point[]): Point {
  const n = polygon.length;
  return { x: polygon.reduce((s, p) => s + p.x, 0) / n, y: polygon.reduce((s, p) => s + p.y, 0) / n };
}
