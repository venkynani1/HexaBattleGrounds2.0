import type { Checkpoint } from '../../shared/campus.ts';
import { SQUAD_SIZE } from '../../shared/constants.ts';
import type { CapacityPlan } from '../../shared/protocol.ts';
import type { Engine } from './engine.ts';
import { seededRandom, shuffle } from './ids.ts';
import type { Squad } from './state.ts';

/* How many people fit where. Everything here about people on the move is an estimate from their latest scans. */

export const capacityOf = (e: Engine, station: Checkpoint): number => station.capacity ?? e.state.config.stationCapacity;

/** Whole squads that a set of stations holds, with stations in one zone sharing the room of that zone. */
class Room {
  private readonly stations = new Map<string, number>();
  private readonly zones = new Map<string, number>();
  private readonly e: Engine;
  readonly spots: Checkpoint[];
  constructor(e: Engine, spots: Checkpoint[]) { this.e = e; this.spots = spots; }
  private left(c: Checkpoint): number {
    const zone = this.e.zoneOf(c);
    return Math.min(capacityOf(this.e, c) - (this.stations.get(c.id) ?? 0), (zone.capacity ?? Infinity) - (this.zones.get(zone.id) ?? 0));
  }
  add(c: Checkpoint, people: number): void {
    this.stations.set(c.id, (this.stations.get(c.id) ?? 0) + people);
    this.zones.set(c.zoneId, (this.zones.get(c.zoneId) ?? 0) + people);
  }
  /** The emptiest place that still has room for a whole squad. `spots` was shuffled, which settles ties fairly. */
  find(): Checkpoint | undefined {
    const share = (c: Checkpoint) => {
      const zone = this.e.zoneOf(c);
      return Math.max((this.stations.get(c.id) ?? 0) / capacityOf(this.e, c), zone.capacity ? (this.zones.get(zone.id) ?? 0) / zone.capacity : 0);
    };
    let best: Checkpoint | undefined;
    for (const c of this.spots) if (this.left(c) >= SQUAD_SIZE && (!best || share(c) < share(best))) best = c;
    return best;
  }
  fill(squads: number): number {
    let placed = 0;
    for (let c = this.find(); c && placed < squads; c = this.find()) { this.add(c, SQUAD_SIZE); placed += 1; }
    return placed;
  }
}

const spawnStations = (e: Engine): Checkpoint[] => e.openStations().filter((c) => e.zoneOf(c).spawn);

/** What fits, before anyone is sent anywhere. Late joiners keep their seat, so every squad counts as four people. */
export function capacityPlan(e: Engine): CapacityPlan {
  const { config, squads } = e.state;
  const wanted = Object.keys(squads).length;
  const spots = spawnStations(e);
  const perWave = new Room(e, spots).fill(Number.MAX_SAFE_INTEGER);
  const waves = perWave ? Math.max(1, Math.ceil(wanted / perWave)) : 1;
  const problems: string[] = [];
  if (spots.length && waves > config.spawnWaves) {
    const room = perWave * config.spawnWaves;
    problems.push(`There is room for ${room} squads (${room * SQUAD_SIZE} people) at the spawn stations, but ${wanted} have joined. Approve more spawn stations, raise a capacity that you have measured, or let squads go in ${waves > 4 ? 'more' : waves} groups under Rules.`);
  }
  const shared = new Map<string, Checkpoint[]>();
  for (const c of e.openStations()) shared.set(c.zoneId, [...(shared.get(c.zoneId) ?? []), c]);
  const warnings = [...shared.values()].flatMap((list) => {
    const zone = e.zoneOf(list[0]!);
    const sum = list.reduce((n, c) => n + capacityOf(e, c), 0);
    if (list.length < 2) return [];
    if (!zone.capacity) return [`${zone.name} has ${list.length} stations and no limit for the whole zone. Set one if people share the same space.`];
    return zone.capacity < sum ? [`${zone.name} holds ${zone.capacity} people in all, fewer than the ${sum} its ${list.length} stations allow. The zone's limit is used.`] : [];
  });
  return {
    squads: wanted, people: wanted * SQUAD_SIZE, squadsPerWave: perWave, wavesNeeded: waves, waves: config.spawnWaves,
    spawns: spots.map((c) => ({ id: c.id, label: c.label, capacity: capacityOf(e, c), zoneCapacity: e.zoneOf(c).capacity ?? null })), problems, warnings,
  };
}

/** Sends every squad to a spawn with room for all of it. Returns how many groups that took. */
export function assignSpawns(e: Engine): number {
  const random = seededRandom(`${e.seed}/spawns`);
  const spots = shuffle(random, spawnStations(e));
  const squads = shuffle(random, Object.values(e.state.squads).sort((a, b) => (a.number ?? 0) - (b.number ?? 0)));
  let wave = 0;
  let room = new Room(e, spots);
  for (const squad of squads) {
    let c = room.find();
    if (!c) { wave += 1; room = new Room(e, spots); c = room.find(); }
    if (!c) throw new Error('No spawn has room for a squad');
    room.add(c, SQUAD_SIZE);
    squad.spawnId = c.id;
    squad.wave = wave;
  }
  return wave + 1;
}

/** A spawn that shuts during deployment sends its squads to another one, if there is room. */
export function moveFromClosedSpawns(e: Engine): void {
  if (e.state.status !== 'deploy') return;
  const all = Object.values(e.state.squads);
  for (const squad of all) {
    if (squad.spawnId && e.stationOpen(e.station(squad.spawnId))) continue;
    const room = new Room(e, spawnStations(e));
    for (const other of all) if (other !== squad && other.spawnId && (other.wave ?? 0) === (squad.wave ?? 0)) { const c = e.findStation(other.spawnId); if (c && e.stationOpen(c)) room.add(c, SQUAD_SIZE); }
    const to = room.find();
    squad.spawnId = to?.id ?? null;
    for (const m of e.members(squad.id)) m.deployed = false;
    if (to) e.emit({ squadId: squad.id }, 'spawn', `Your spawn has closed. Your new spawn is ${to.label}`, 'warn');
    else {
      e.emit({ squadId: squad.id }, 'spawn', 'Your spawn has closed. Wait where you are. You start from any open station once the match is live', 'warn');
      e.emit({ host: true }, 'spawn', `${squad.name} has no spawn: every open one is full. They wait, and start from any station once the match is live`, 'bad');
    }
  }
}

/* ---------- During play ---------- */

export interface Occupancy { stations: Map<string, number>; zones: Map<string, number> }
export function occupancy(e: Engine): Occupancy {
  const stations = new Map<string, number>();
  const zones = new Map<string, number>();
  for (const p of Object.values(e.state.players)) {
    const at = e.presence(p);
    if (!at) continue;
    stations.set(at.station.id, (stations.get(at.station.id) ?? 0) + 1);
    zones.set(at.zone.id, (zones.get(at.zone.id) ?? 0) + 1);
  }
  return { stations, zones };
}

export function isFull(e: Engine, station: Checkpoint, now = occupancy(e)): boolean {
  const zone = e.zoneOf(station);
  return (now.stations.get(station.id) ?? 0) >= capacityOf(e, station) || (zone.capacity !== undefined && (now.zones.get(zone.id) ?? 0) >= zone.capacity);
}

/** Tells the Game Master once when a place fills up, and again only after it has emptied a little. */
export function watchCrowds(e: Engine): void {
  const now = occupancy(e);
  const known = new Set(e.state.crowded);
  const next: string[] = [];
  const look = (id: string, name: string, people: number, limit: number) => {
    if (people >= limit) {
      next.push(id);
      if (!known.has(id)) e.emit({ host: true }, 'crowded', `${name} is full: about ${people} people for ${limit} places, going by recent scans. Send squads elsewhere, or close it for a while`, 'bad', { place: id });
    } else if (known.has(id) && people > limit * 0.75) next.push(id);
  };
  for (const c of e.openStations()) look(c.id, c.label, now.stations.get(c.id) ?? 0, capacityOf(e, c));
  for (const z of e.zones()) if (z.capacity && z.kind === 'play') look(z.id, z.name, now.zones.get(z.id) ?? 0, z.capacity);
  if (next.length || known.size) e.state.crowded = next;
}

/** Spreads the qualified squads over the check-in points of the Core. */
export function assignCore(e: Engine, squad: Squad): void {
  const points = e.content.campus.checkpoints.filter((c) => c.enabled && !e.state.shutStations.includes(c.id) && e.zoneOf(c).core && e.zoneOf(c).kind === 'play');
  const load = (c: Checkpoint) => Object.values(e.state.squads).filter((q) => q.coreId === c.id).length * SQUAD_SIZE / capacityOf(e, c);
  squad.coreId = points.toSorted((a, b) => load(a) - load(b))[0]?.id ?? null;
}
