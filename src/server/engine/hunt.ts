import { centroid, pointInPolygon } from '../../shared/campus.ts';
import type { Checkpoint, Floor, Point, Zone } from '../../shared/campus.ts';
import type { CircleView, PersonRow, PlaceView, Position } from '../../shared/protocol.ts';
import { fallDown } from './combat.ts';
import type { Engine } from './engine.ts';
import { PASS_PREFIX, readableCode, stripPrefix } from './ids.ts';
import { openChallenge } from './operations.ts';
import { must } from './state.ts';
import type { Place, Player, Squad } from './state.ts';

/* The live location game: positions, hidden QR codes and their clues, the pass, and the price of being outside. */

/** A phone that is less sure than this about where it is says nothing useful. */
const MAX_ACCURACY_M = 50;
/** Near a window, phones often claim to be outside. Someone last seen indoors has to be this certain to be moved. */
const LEAVING_ACCURACY_M = 25;
const CLUE_COOLDOWN_MS = 90_000;

/* ---------- Positions ---------- */

export function locate(e: Engine, p: Player, on: boolean, position?: Position): unknown {
  p.sharing = on;
  // Outside a match, nobody's position is taken.
  if (!on || !position || !e.state.config.hunt || (e.state.status !== 'deploy' && !e.playing)) return {};
  const old = p.place;
  for (const { floor, fit } of e.fits) {
    const at = fit.place(position);
    if (at.x < 0 || at.x > 1000 || at.y < 0 || at.y > 1000) continue;
    const zone = floor.zones.find((z) => z.kind === 'play' && pointInPolygon(at, z.polygon));
    const outdoors = !old || e.fits.some((f) => f.floor.id === old.floorId);
    if (position.accuracyM > (outdoors ? MAX_ACCURACY_M : LEAVING_ACCURACY_M) || (!outdoors && !zone)) return {};
    p.place = { floorId: floor.id, zoneId: zone?.id ?? null, x: Math.round(at.x), y: Math.round(at.y), at: e.clock, gps: true, slack: Math.round(position.accuracyM * fit.unitsPerMetre) };
    return {};
  }
  return {};
}

export function placeAtStation(e: Engine, p: Player, station: Checkpoint): void {
  const floor = e.floorOf(station.zoneId);
  p.place = { floorId: floor.id, zoneId: station.zoneId, ...station.position, at: e.clock, gps: false, slack: 0 };
}

const show = (place: Place): PlaceView => ({ floorId: place.floorId, x: place.x, y: place.y, at: Math.round(place.at / 1000) * 1000, gps: place.gps });

/** For the player's own squad and the Game Master. */
export const exactPlace = (p: Player): PlaceView | null => (p.place ? show(p.place) : null);

/** A spot inside the zone that belongs to this player, so that several people there do not cover each other. */
function spread(e: Engine, zone: Zone, playerId: string): Point {
  const c = centroid(zone.polygon);
  const reach = Math.min(...zone.polygon.map((v) => Math.hypot(v.x - c.x, v.y - c.y))) * 0.5;
  const turn = ([...playerId].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 3600, 7) / 1800) * Math.PI;
  const p = { x: Math.round(c.x + (Math.cos(turn) * reach) / e.floorOf(zone.id).aspect), y: Math.round(c.y + Math.sin(turn) * reach) };
  return pointInPolygon(p, zone.polygon) ? p : { x: Math.round(c.x), y: Math.round(c.y) };
}

/** Everyone's position as rivals may see it. A scan gives away the zone, but never the spot where the QR code hangs. */
export function people(e: Engine): PersonRow[] {
  const s = e.state;
  if (!s.config.hunt) return [];
  return Object.values(s.players).map((p) => {
    const squad = s.squads[p.squadId]!;
    const { place } = p;
    const zone = place && !place.gps && place.zoneId ? e.findZone(place.zoneId) : undefined;
    return {
      id: p.id, name: p.name, squadId: squad.id, squad: squad.number ?? 0, down: p.hp <= 0,
      place: place ? { ...show(place), ...(zone ? spread(e, zone, p.id) : {}) } : null,
    };
  });
}

/* ---------- The zone ---------- */

interface Circle { floor: Floor; centre: Point; radius(isOpen: (z: Zone) => boolean): number }

/** The circle sits on the map that holds the Core, and is as wide as the open zones there need it to be. */
function circle(e: Engine): Circle | null {
  const core = e.openStations().map((c) => e.zoneOf(c)).find((z) => z.core) ?? e.zones().find((z) => z.core);
  if (!core) return null;
  const floor = e.floorOf(core.id);
  const cores = floor.zones.filter((z) => z.core).map((z) => centroid(z.polygon));
  const centre = centroid(cores);
  const reach = (z: Zone) => Math.max(...z.polygon.map((v) => Math.hypot((v.x - centre.x) * floor.aspect, v.y - centre.y)));
  return { floor, centre, radius: (isOpen) => Math.ceil(Math.max(...floor.zones.filter((z) => z.kind === 'play' && (z.core || isOpen(z))).map(reach))) };
}

export function circleView(e: Engine): CircleView | null {
  const { config, status, timeline } = e.state;
  if (!config.hunt || !timeline || status === 'ended') return null;
  const c = circle(e);
  if (!c) return null;
  const r = c.radius((z) => e.zoneOpen(z));
  const ring = timeline.rings.find((x) => !x.closed);
  const at = status === 'finale' ? null : (ring?.at ?? timeline.finaleAt);
  const next = at === null ? null : { at, r: c.radius((z) => e.zoneOpen(z) && (e.zoneClosesAt(z) ?? Infinity) > at) };
  return { floorId: c.floor.id, x: Math.round(c.centre.x), y: Math.round(c.centre.y), r, next };
}

export function isOutside(e: Engine, p: Player): boolean {
  const { place } = p;
  if (!place) return false;
  const zone = place.zoneId ? e.findZone(place.zoneId) : undefined;
  if (zone) return !e.zoneOpen(zone);
  // Between zones, on a path or a lawn, the circle decides, and the phone gets the benefit of the doubt.
  const c = circle(e);
  if (!c || c.floor.id !== place.floorId) return false;
  const away = Math.hypot((place.x - c.centre.x) * c.floor.aspect, place.y - c.centre.y);
  return away > c.radius((z) => e.zoneOpen(z)) + place.slack;
}

/** Slow on purpose. Closures are announced minutes ahead, so walking is always fast enough. */
export function hurtOutside(e: Engine): void {
  const { config, status } = e.state;
  if (!config.hunt || status !== 'live' || config.zoneDamage === 0) return;
  for (const p of Object.values(e.state.players)) {
    if (p.hp <= 0 || !isOutside(e, p)) { p.zoneHitAt = null; continue; }
    if (p.zoneHitAt == null) {
      p.zoneHitAt = e.clock + Math.max(config.zoneGraceSec, 1) * 1000;
      e.emit({ playerId: p.id }, 'zone.out', `You are outside the zone. Walk to an open zone and scan any QR there. You lose ${config.zoneDamage} HP every ${config.zoneEverySec} seconds from ${config.zoneGraceSec} seconds on`, 'bad');
    }
    while (p.zoneHitAt !== null && p.zoneHitAt <= e.clock && p.hp > 0) {
      p.hp = Math.max(0, p.hp - config.zoneDamage);
      p.zoneHitAt += config.zoneEverySec * 1000;
    }
    if (p.hp > 0) continue;
    p.zoneHitAt = null;
    fallDown(e, p);
    e.emit({ playerId: p.id }, 'down', 'You were outside the zone for too long. Stay where you are until you recover', 'bad');
    e.emit({ all: true }, 'knockout', `${p.name} of ${e.squad(p.squadId).name} was caught outside the zone`, 'info', { target: p.id, zone: true });
  }
}

/* ---------- Hidden QR codes ---------- */

export const knows = (e: Engine, squad: Squad, station: Checkpoint): boolean =>
  !e.state.config.hunt || squad.visited.includes(station.id) || squad.spawnId === station.id || (e.state.status === 'finale' && e.zoneOf(station).core);

/** What a squad may read about a station: its label if they have been there, otherwise only its number. */
export const nameFor = (e: Engine, squad: Squad, station: Checkpoint): string => (knows(e, squad, station) ? station.label : e.qrName(station));

/** For news that everyone hears. */
export const publicName = (e: Engine, station: Checkpoint): string => (e.state.config.hunt ? `${e.qrName(station)} in ${e.zoneOf(station).name}` : station.label);

export function whereIs(e: Engine, station: Checkpoint): string {
  const { building, floor, zone } = e.zoneRef(station.zoneId);
  return [building.name, floor.name, zone.name].filter((x, i, all) => all.indexOf(x) === i).join(', ');
}

/** The Stalker's pulse in this game: the nearest QR code the squad has not found yet, with its clue. */
export function clue(e: Engine, p: Player, squad: Squad): unknown {
  const hidden = e.openStations().filter((c) => !knows(e, squad, c) && !squad.clues?.includes(c.id));
  must(hidden.length, 'no_clue', 'You have clues for every open QR code');
  const from = p.place;
  const far = (c: Checkpoint): number => {
    if (!from) return 0;
    const floor = e.floorOf(c.zoneId);
    if (floor.id === from.floorId) return Math.hypot((c.position.x - from.x) * floor.aspect, c.position.y - from.y);
    return e.zoneRef(c.zoneId).building.floors.some((f) => f.id === from.floorId) ? 2_000 : 4_000;
  };
  // One in a zone about to close would only lead the squad outside.
  const closing = (c: Checkpoint) => ((e.zoneClosesAt(e.zoneOf(c)) ?? Infinity) - e.clock < 180_000 ? 10_000 : 0);
  const spent = (c: Checkpoint) => (e.content.campus.missions.some((m) => m.enabled && m.checkpointId === c.id) ? 0 : 1_000);
  const [found] = hidden.map((c) => ({ c, cost: far(c) + closing(c) + spent(c) })).sort((a, b) => a.cost - b.cost);
  const station = found!.c;
  squad.clues = [...(squad.clues ?? []), station.id];
  p.pulseAt = e.clock + CLUE_COOLDOWN_MS;
  const note = `Clue: ${e.qrName(station)} is in ${whereIs(e, station)}${station.clue ? `. ${station.clue}` : ''}`;
  e.emit({ squadId: squad.id }, 'clue', note, 'good', { playerId: p.id, stationId: station.id });
  return { note };
}

/* ---------- The pass ---------- */

/** Different QR codes at which the squad has finished at least one mission. */
export const solvedQrs = (e: Engine, squad: Squad): number =>
  new Set(Object.entries(squad.missions).flatMap(([id, m]) => (m.status === 'done' ? (e.mission(id)?.checkpointId ?? []) : []))).size;

export function checkPass(e: Engine, squad: Squad): void {
  if (e.state.config.hunt && !squad.pass && solvedQrs(e, squad) >= e.state.config.passQrs) grantPass(e, squad);
}

export function grantPass(e: Engine, squad: Squad): void {
  squad.pass = { code: readableCode(8), scanned: false };
  e.emit({ squadId: squad.id }, 'pass', 'You earned the pass! Show it to the Game Master at the Shadow Core before the final challenge', 'good');
  e.emit({ all: true }, 'pass.news', `${squad.name} earned a pass to the final challenge`, 'warn');
}

export function scanPass(e: Engine, text: string): unknown {
  const { config, status, squads, challengeAt } = e.state;
  must(config.hunt, 'no_pass', 'This match does not use passes');
  must(e.playing && !e.paused, 'not_live', 'Passes are scanned while the match is running');
  const code = stripPrefix(text, PASS_PREFIX);
  const squad = Object.values(squads).find((q) => q.pass?.code === code);
  must(squad?.pass, 'bad_pass', 'That is not a pass from this match');
  must(!squad.pass.scanned, 'already', `${squad.name} is already in`);
  must(status === 'live' || !challengeAt, 'too_late', 'The final challenge has already started');
  squad.pass.scanned = true;
  e.emit({ squadId: squad.id }, 'pass.scanned', 'Your pass is accepted. You are in the final challenge', 'good');
  return { note: `${squad.name} is in the final challenge` };
}

/** Passes that were earned and not scanned yet hold the start up, but only once. */
export function challengeDue(e: Engine): number | null {
  const { config, status, timeline, squads, challengeAt } = e.state;
  if (!config.hunt || status !== 'finale' || challengeAt || !timeline) return null;
  const waiting = Object.values(squads).some((q) => q.pass && !q.pass.scanned);
  return timeline.finaleAt + Math.min(config.gatherSec * 1000 * (waiting ? 2 : 1), (timeline.endAt - timeline.finaleAt) / 2);
}

export function startChallenge(e: Engine): void {
  const { state } = e;
  state.challengeAt = Math.max(e.clock, 1);
  const inside = Object.values(state.squads).filter((q) => q.pass?.scanned);
  for (const squad of inside) openChallenge(e, squad);
  if (inside.length) e.emit({ all: true }, 'challenge', `The final challenge has started for ${inside.map((q) => q.name).join(', ')}`, 'warn');
  else e.emit({ host: true }, 'challenge', 'No squad has a scanned pass, so nobody can play the final challenge. End the match when you are ready', 'warn');
}
