import type { Checkpoint, Zone } from '../../shared/campus.ts';
import type { Point } from '../../shared/campus.ts';
import { offset } from '../../shared/geo.ts';
import type { PersonRow, Position, RadarCircle, SpotView } from '../../shared/protocol.ts';
import type { Engine } from './engine.ts';
import type { Player } from './state.ts';

/*
 * The map that players see: people and the safe circle, in metres around one point of the site, and nothing else. It
 * needs no floor plan. Phones give their own position, and every scan that comes with one teaches the game where that
 * QR code hangs, so later scans can place people whose phones have lost the sky.
 */

/** A phone that is less sure than this says nothing useful. Indoors 30 to 60 metres is normal, and still better than nothing. */
const MAX_ACCURACY_M = 75;
const GOOD_ACCURACY_M = 30;
/** For this long, a scan is worth more than a vague fix. */
const SCAN_HOLDS_MS = 60_000;
/** An older position says nothing about where someone stands now. */
const FRESH_MS = 90_000;
/** One wild reading must not move a station that several phones agreed on. */
const OUTLIER_M = 120;
const MARGIN_M = 30;

/** Everything is measured from the Core when its coordinates are known, otherwise from the first phone heard. */
function origin(e: Engine, first?: Position): { lat: number; lng: number } | null {
  const s = e.state;
  if (!s.origin) {
    const placed = e.content.campus.checkpoints.filter((c) => c.geo && e.findZone(c.zoneId));
    const known = (placed.find((c) => e.zoneOf(c).core) ?? placed[0])?.geo ?? first;
    s.origin = known ? { lat: known.lat, lng: known.lng } : null;
  }
  return s.origin;
}

/** Where a station is, from the Game Master or from what earlier scans reported. */
function stationSpot(e: Engine, station: Checkpoint): Point | null {
  const from = origin(e);
  if (!from) return null;
  return station.geo ? offset(station.geo, from) : (e.state.learned?.[station.id] ?? null);
}

export function track(e: Engine, p: Player, position: Position, wall: number): void {
  const from = origin(e, position);
  if (!from || position.accuracyM > MAX_ACCURACY_M) return;
  if (p.spot && !p.spot.gps && position.accuracyM > GOOD_ACCURACY_M && e.clock - p.spot.at < SCAN_HOLDS_MS) return;
  const at = offset(position, from);
  p.spot = { x: Math.round(at.x), y: Math.round(at.y), at: e.clock, gps: true, slack: Math.round(position.accuracyM), wall };
}

export function trackScan(e: Engine, p: Player, station: Checkpoint, position: Position | undefined, wall: number): void {
  if (position && position.accuracyM <= GOOD_ACCURACY_M) {
    const at = offset(position, origin(e, position)!);
    const learned = (e.state.learned ??= {});
    const old = learned[station.id];
    if (!old) learned[station.id] = { ...at, n: 1, by: p.id };
    else if (Math.hypot(at.x - old.x, at.y - old.y) < OUTLIER_M) learned[station.id] = { x: old.x + (at.x - old.x) / (old.n + 1), y: old.y + (at.y - old.y) / (old.n + 1), n: Math.min(old.n + 1, 20) };
    if (p.sharing) track(e, p, position, wall);
    else placeByScan(e, p, station);
    return;
  }
  if (!placeByScan(e, p, station) && position && p.sharing) track(e, p, position, wall);
}

/** Where the QR code hangs, which is not a phone's position and is never shown as one. */
function placeByScan(e: Engine, p: Player, station: Checkpoint): boolean {
  const at = stationSpot(e, station);
  if (at) p.spot = { x: Math.round(at.x), y: Math.round(at.y), at: e.clock, gps: false, slack: MARGIN_M };
  return at !== null;
}

/** People who scanned the same code would stand on one another, so each gets a few metres of their own. */
export function spotOf(p: Player): SpotView | null {
  if (!p.spot) return null;
  const { x, y, at, gps } = p.spot;
  const turn = gps ? 0 : ([...p.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 3600, 7) / 1800) * Math.PI;
  const aside = gps ? 0 : 7;
  return { x: Math.round(x + Math.cos(turn) * aside), y: Math.round(y + Math.sin(turn) * aside), at: Math.round(at / 1000) * 1000, gps };
}

/** Rivals do not need to know to the metre. Squads get exact positions of their own people with their own view. */
function roughly(spot: SpotView | null, grid: number): SpotView | null {
  if (!spot || grid <= 1) return spot;
  const round = (v: number) => Math.round(v / grid) * grid || 0;
  return { ...spot, x: round(spot.x), y: round(spot.y) };
}

/** Everyone in the match, for everyone in the match. */
export function people(e: Engine): PersonRow[] {
  const s = e.state;
  if (!s.config.hunt) return [];
  return Object.values(s.players).map((p) => {
    const squad = s.squads[p.squadId]!;
    // A scan is shown for as long as the check-in counts, and with its age.
    const last = s.status !== 'ended' && p.lastStationId && p.scannedAt !== undefined && e.clock - p.scannedAt <= s.config.presenceSec * 1000 ? p.scannedAt : null;
    const station = last !== null ? e.findStation(p.lastStationId!) : undefined;
    return {
      id: p.id, name: p.name, squadId: squad.id, squad: squad.number ?? 0, down: p.hp <= 0,
      spot: roughly(spotOf(p), s.config.rivalGridM), qr: station && last !== null ? { number: e.qrNumber(station), at: Math.round(last / 1000) * 1000 } : null,
    };
  });
}

interface Circle { x: number; y: number; r: number; /** Every open station is inside, so being outside means being out. */ sure: boolean }

/** The safe circle for one set of open zones. `left` runs from 1, nothing has closed yet, to 0, the finale. */
function circleFor(e: Engine, isOpen: (z: Zone) => boolean, left: number): Circle | null {
  const stations = e.content.campus.checkpoints.filter((c) => c.enabled && !e.state.shutStations.includes(c.id) && e.zoneOf(c).kind === 'play');
  const spots = (list: Checkpoint[]): Point[] => list.flatMap((c) => stationSpot(e, c) ?? []);
  const cores = spots(stations.filter((c) => e.zoneOf(c).core));
  if (cores.length === 0) return null;
  const x = cores.reduce((n, c) => n + c.x, 0) / cores.length;
  const y = cores.reduce((n, c) => n + c.y, 0) / cores.length;
  const open = stations.filter((c) => e.zoneOf(c).core || isOpen(e.zoneOf(c)));
  const known = spots(open);
  const reach = Math.max(...known.map((c) => Math.hypot(c.x - x, c.y - y))) + MARGIN_M;
  const sure = known.length === open.length;
  const planned = MARGIN_M * 2 + (e.state.config.zoneRadiusM - MARGIN_M * 2) * left;
  return { x: Math.round(x), y: Math.round(y), r: Math.round(sure ? reach : Math.max(reach, planned)), sure };
}

function circles(e: Engine): { now: Circle; next: { r: number; at: number } | null } | null {
  const { status, timeline } = e.state;
  if (!timeline) return null;
  const closed = timeline.rings.filter((r) => r.closed).length;
  const stages = timeline.rings.length + 1;
  const finale = status === 'finale' || status === 'ended';
  const now = circleFor(e, (z) => e.zoneOpen(z), finale ? 0 : 1 - closed / stages);
  if (!now) return null;
  if (finale) return { now, next: null };
  const at = timeline.rings.find((r) => !r.closed)?.at ?? timeline.finaleAt;
  const next = circleFor(e, (z) => e.zoneOpen(z) && (e.zoneClosesAt(z) ?? Infinity) > at, 1 - (closed + 1) / stages)!;
  return { now, next: { at, r: Math.min(now.r, next.r) } };
}

export function radarCircle(e: Engine): RadarCircle | null {
  if (!e.state.config.hunt || e.state.status === 'ended') return null;
  const c = circles(e);
  return c && { x: c.now.x, y: c.now.y, r: c.now.r, next: c.next };
}

/** What a fresh phone position says about being outside. Null when it cannot tell. */
export function outsideCircle(e: Engine, p: Player): boolean | null {
  if (!p.spot?.gps || e.clock - p.spot.at > FRESH_MS) return null;
  const c = circles(e)?.now;
  if (!c) return null;
  const away = Math.hypot(p.spot.x - c.x, p.spot.y - c.y);
  if (away <= c.r) return false;
  // On the edge, and where the circle is only an estimate, the phone gets the benefit of the doubt.
  return c.sure && away > c.r + p.spot.slack ? true : null;
}

/** The numbers of the QR codes that close next, so that nobody needs a floor plan to know where not to go. */
export function closingNumbers(e: Engine, ring: number): number[] {
  return e.content.campus.checkpoints.filter((c) => c.enabled && e.zoneOf(c).kind === 'play' && e.zoneOf(c).closesAtRing === ring).map((c) => e.qrNumber(c)).sort((a, b) => a - b);
}
