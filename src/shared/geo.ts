import type { Campus, Floor, Point } from './campus.ts';

export interface LatLng { lat: number; lng: number }

const RAD = Math.PI / 180;
const EARTH_M = 6_371_000;
/** Reference points closer together than this cannot tell which way the map is turned. */
const MIN_SPREAD_M = 30;

/** Metres east and south of an origin. South, because map positions grow downwards. */
export const offset = (p: LatLng, from: LatLng): Point => ({
  x: (p.lng - from.lng) * RAD * Math.cos(from.lat * RAD) * EARTH_M,
  y: (from.lat - p.lat) * RAD * EARTH_M,
});

export function metresBetween(a: LatLng, b: LatLng): number {
  const d = offset(b, a);
  return Math.hypot(d.x, d.y);
}

export interface MapFit {
  /** Turns a phone's position into a map position. It may fall outside the map. */
  place(at: LatLng): Point;
  unitsPerMetre: number;
  /** How far, in metres, the reference points sit from where this fit puts them. */
  errorM: number;
}

/**
 * Works out how a floor's map lies on the ground, from stations whose real coordinates are known. Two are enough; more
 * even out the errors. Returns null when there are too few, or they are too close together.
 */
export function fitMap(aspect: number, known: { position: Point; geo: LatLng }[]): MapFit | null {
  if (known.length < 2) return null;
  const n = known.length;
  const origin = { lat: known.reduce((s, k) => s + k.geo.lat, 0) / n, lng: known.reduce((s, k) => s + k.geo.lng, 0) / n };
  // Stored x runs from 0 to 1000 whatever the shape of the plan, so it is stretched before measuring.
  const map = known.map((k) => ({ x: k.position.x * aspect, y: k.position.y }));
  const mid = { x: map.reduce((s, p) => s + p.x, 0) / n, y: map.reduce((s, p) => s + p.y, 0) / n };
  const ground = known.map((k) => offset(k.geo, origin));
  if (Math.max(...ground.map((g) => Math.hypot(g.x - ground[0]!.x, g.y - ground[0]!.y))) < MIN_SPREAD_M) return null;

  // Least squares for one turn and one scale, with no mirroring.
  let size = 0;
  let cos = 0;
  let sin = 0;
  ground.forEach((g, i) => {
    const m = { x: map[i]!.x - mid.x, y: map[i]!.y - mid.y };
    size += g.x * g.x + g.y * g.y;
    cos += g.x * m.x + g.y * m.y;
    sin += g.x * m.y - g.y * m.x;
  });
  cos /= size;
  sin /= size;
  const unitsPerMetre = Math.hypot(cos, sin);
  if (unitsPerMetre < 1e-6) return null;
  const turn = (g: Point): Point => ({ x: mid.x + cos * g.x - sin * g.y, y: mid.y + sin * g.x + cos * g.y });
  const errorM = Math.sqrt(ground.reduce((s, g, i) => { const p = turn(g); return s + (p.x - map[i]!.x) ** 2 + (p.y - map[i]!.y) ** 2; }, 0) / n) / unitsPerMetre;
  return { unitsPerMetre, errorM, place: (at) => { const p = turn(offset(at, origin)); return { x: p.x / aspect, y: p.y }; } };
}

/** The outdoor maps that can show a phone's own position. */
export function outdoorFits(campus: Campus): { floor: Floor; fit: MapFit }[] {
  return campus.buildings.filter((b) => b.outdoor).flatMap((b) => b.floors.flatMap((floor) => {
    const zones = new Set(floor.zones.map((z) => z.id));
    const fit = fitMap(floor.aspect, campus.checkpoints.flatMap((c) => (c.geo && zones.has(c.zoneId) ? [{ position: c.position, geo: c.geo }] : [])));
    return fit ? [{ floor, fit }] : [];
  }));
}
