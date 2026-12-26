/*
 * Plays a full event in memory, second by second on the match clock, and shows how it would turn out: who earns a
 * pass, who needs catch-ups, who gets stuck, and how long things take. The same seed always gives the same match.
 *
 *   npm run rehearse -- --squads 25 --seeds 5
 *   npm run rehearse -- --squads 25 --campus my-campus.json     (every station in it is treated as approved)
 *   Add --waves 2 when there are more squads than the spawns can take at once.
 *
 * Nothing is injected: no passes from the Game Master, no skipped waits, no changed closing times. What it cannot know
 * is how hard a puzzle is for people, or how long they walk. Those numbers are the assumptions below, so read the
 * outcome as "if squads are about this quick", and measure the real ones at a rehearsal.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CampusSchema } from '../src/shared/campus.ts';
import type { Campus } from '../src/shared/campus.ts';
import { siruseriConfig } from '../src/shared/config.ts';
import type { GameConfig } from '../src/shared/config.ts';
import { ROLES } from '../src/shared/constants.ts';
import type { Role } from '../src/shared/constants.ts';
import type { PlayerCommand, PlayerView } from '../src/shared/protocol.ts';
import { sampleCampus } from '../src/shared/sample-campus.ts';
import { createMatch, Engine } from '../src/server/engine/engine.ts';
import { GameError } from '../src/server/engine/state.ts';
import { playerView } from '../src/server/engine/view.ts';
import { solve } from './solve.ts';

/** How squads are assumed to behave. Each range is from the quickest to the slowest, in seconds. */
export const ASSUMED = {
  walkSec: [50, 170],
  searchSec: [10, 110],
  gatherSec: [2, 25],
  /** The part of a challenge's time limit that solving it takes. */
  solveShare: [0.4, 0.95],
  /** How often a squad does not get there in time, by level. */
  failChance: [0.12, 0.22, 0.35],
  /** How often the first answer is a wrong one. */
  slipChance: 0.2,
};

export interface Rehearsal {
  squads: number; players: number; matchMin: number; commands: number; refusals: Record<string, number>;
  passes: { earned: number; catchup: number; host: number; none: number };
  /** Minutes of play until the pass, for the squads that got one. */
  passMin: { first: number; median: number; last: number } | null;
  /** Solved fewer than half of what the pass needs, came too late with a pass, and captured the Core. */
  stalled: number; late: number; finished: number;
  challenges: { started: number; solved: number; failed: number; calledOff: number; medianSec: number };
  solvedPerSquad: { least: number; median: number; most: number };
  duplicates: number;
  /** Most people standing at one station before the final, and how often a squad found nothing to do where it went. */
  busiest: number; waits: number;
}

export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
const middle = (list: number[]): number => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

export function rehearse({ squads = 25, seed = 1, campus = sampleCampus(), config = siruseriConfig(), assumed = ASSUMED }: { squads?: number; seed?: number; campus?: Campus; config?: GameConfig; assumed?: typeof ASSUMED } = {}): Rehearsal {
  const random = seeded(seed);
  const between = ([low, high]: number[]): number => low! + random() * (high! - low!);
  const codes = Object.fromEntries(campus.checkpoints.map((c, i) => [c.id, `STATN${String(i + 100)}`]));
  let engine = new Engine(createMatch(config), { campus, stationCodes: codes, badgeTags: {} }, seeded(seed + 1000));
  let now = 1_800_000_000_000;
  const refusals: Record<string, number> = {};
  let commands = 0;
  const say = (id: string, command: PlayerCommand): Record<string, unknown> | null => {
    try { const out = engine.command(id, command, now); commands += 1; return (out ?? {}) as Record<string, unknown>; } catch (e) {
      if (!(e instanceof GameError)) throw e;
      refusals[e.code] = (refusals[e.code] ?? 0) + 1;
      return null;
    }
  };

  type Crew = Record<Role, string> & { squadId: string };
  const crews: Crew[] = Array.from({ length: squads }, (_, i) => {
    const crew = {} as Crew;
    let code = '';
    for (const role of ROLES) {
      const p = engine.join({ matchCode: engine.state.code, name: `Bot ${i + 1} ${role}`, role, squad: code ? { mode: 'join', code } : { mode: 'create', name: `Bots ${i + 1}` } });
      code ||= engine.state.squads[p.squadId]!.code;
      Object.assign(crew, { [role]: p.id, squadId: p.squadId });
      engine.setOnline(p.id, true, now);
      say(p.id, { type: 'check', camera: 'ok' });
      if (engine.mustShare(p)) say(p.id, { type: 'locate', on: true });
      say(p.id, { type: 'ready', ready: true });
    }
    return crew;
  });
  // Ids and the seed of a match are secret and never the same. Here they have to be, or the match could not be repeated.
  let saved = JSON.stringify({ ...engine.state, id: 'rehearsal', seed: `seed-${seed}`, secret: 'rehearsal' });
  for (const [i, crew] of crews.entries()) for (const key of ['squadId', ...ROLES] as const) {
    const id = `bot-${String(i + 1).padStart(2, '0')}-${key}`;
    saved = saved.replaceAll(crew[key], id);
    crew[key] = id;
  }
  engine = new Engine(JSON.parse(saved) as typeof engine.state, engine.content, seeded(seed + 1000));
  engine.host({ type: 'start' }, now);

  let busiest = 0;
  let waits = 0;
  let late = 0;
  /** Where each squad really stands, which the server can only estimate from scans. */
  const standing = new Map<Crew, string>();
  const solveSec: number[] = [];
  const passAt: number[] = [];
  const squadOf = (crew: Crew) => engine.state.squads[crew.squadId]!;
  const view = (id: string): PlayerView => playerView(engine, id)!;
  const status = () => engine.state.status;
  const everyone = (crew: Crew, command: PlayerCommand): boolean => ROLES.map((r) => say(crew[r], command)).some(Boolean);

  /** One squad, from the start to the end. It says how many seconds it needs for each thing it does. */
  function* play(crew: Crew): Generator<number> {
    const squad = squadOf(crew);
    const visited = new Map<string, number>();
    yield between(assumed.walkSec);
    everyone(crew, { type: 'scan', code: codes[squad.spawnId!]! });
    while (status() === 'deploy') yield 5;

    while (status() === 'live') {
      const have = view(crew.scout);
      if (!squad.pass && have.squad.catchUp && have.squad.catchUp.readyAt <= engine.clock && have.me.presence) {
        if (say(crew.scout, { type: 'catchup.start' })) { yield* work(crew, 'catchup'); continue; }
      }
      const solved = new Set(campus.missions.filter((m) => squad.missions[m.id]?.status === 'done').map((m) => m.checkpointId));
      // They do not know where the QR codes are. They come upon one that they have not solved, or have to go back to one.
      const open = engine.openStations().filter((c) => campus.missions.some((m) => m.checkpointId === c.id && m.enabled));
      const fresh = open.filter((c) => !solved.has(c.id) && (visited.get(c.id) ?? -Infinity) < engine.clock);
      const choices = fresh.length ? fresh : open;
      const target = choices[Math.floor(random() * choices.length)];
      if (!target) { yield 30; continue; }
      standing.delete(crew);
      yield between(assumed.walkSec) + between(assumed.searchSec);
      if (status() !== 'live') break;
      standing.set(crew, target.id);
      let here = 0;
      for (const role of ROLES) { if (say(crew[role], { type: 'scan', code: codes[target.id]! })) here += 1; yield between(assumed.gatherSec) / 4; }
      visited.set(target.id, engine.clock + 60_000);
      if (here < 2) { waits += 1; continue; }
      const next = view(crew.scout).missions.find((m) => m.here && m.status !== 'active' && m.status !== 'done' && !m.blocked && (m.retryAt ?? 0) <= engine.clock && m.type !== 'relay' && m.type !== 'question');
      if (!next || !say(crew.scout, { type: 'mission.start', missionId: next.id })) { waits += 1; continue; }
      visited.set(target.id, engine.clock + config.challengeCooldownSec * 1000);
      yield* work(crew, next.id);
      if (squad.pass && passAt[crews.indexOf(crew)] === undefined) passAt[crews.indexOf(crew)] = engine.clock;
    }

    if (squad.pass) {
      yield between(assumed.walkSec);
      if (status() !== 'finale') return;
      try { engine.host({ type: 'scanPass', code: squad.pass.code }, now); } catch (e) { if (!(e instanceof GameError)) throw e; late += 1; return; }
      while (status() === 'finale' && !view(crew.scout).core) yield 5;
      const point = () => { const v = view(crew.scout); return campus.checkpoints.find((c) => c.label === v.squad.corePoint)?.id; };
      while (status() === 'finale' && view(crew.scout).core?.stage !== 'captured') {
        const at = point() ?? engine.openStations()[0]?.id;
        if (at) everyone(crew, { type: 'scan', code: codes[at]! });
        const { core } = view(crew.scout);
        if (!core) { yield 10; continue; }
        if (core.stage === 'sync') { yield 5; for (const r of ROLES) say(crew[r], { type: 'core.sync' }); yield 5; continue; }
        yield between([40, 110]);
        const answer = solve(ROLES.map((r) => view(crew[r]).core));
        if (answer) say(core.stage === 'decode' ? crew.gunner : crew.decoder, { type: 'core.submit', answer });
        yield 6;
      }
    }
  }

  /** Works on a challenge until it is solved, runs out, or its station closes. */
  function* work(crew: Crew, id: string): Generator<number> {
    const mine = () => view(crew.decoder).missions.find((m) => m.id === id);
    const first = mine();
    if (!first || first.status !== 'active') return;
    const began = engine.clock;
    const limit = first.deadline! - began;
    if (random() < assumed.failChance[first.difficulty - 1]!) { while (mine()?.status === 'active') yield 5; return; }
    yield (between(assumed.solveShare) * limit) / 1000;
    if (random() < assumed.slipChance && mine()?.status === 'active' && first.board?.kind !== 'breaker') { say(crew.decoder, { type: 'mission.submit', missionId: id, answer: 'not this one' }); yield 12; }
    for (let i = 0; i < 9 && mine()?.status === 'active'; i++) {
      const answer = solve(ROLES.map((r) => view(crew[r]).missions.find((m) => m.id === id)));
      if (!answer) return;
      const out = say(crew.decoder, { type: 'mission.submit', missionId: id, answer });
      if (out?.correct) { solveSec.push((engine.clock - began) / 1000); return; }
      yield 6;
    }
  }

  const runs = crews.map((crew) => ({ at: now, run: play(crew), over: false }));
  const stop = now + (config.deploymentSec + config.durationMin * 60 + 60) * 1000;
  let called = false;
  while (status() !== 'ended' && now < stop) {
    now += 1_000;
    engine.tick(now);
    // Everyone hears that the final is starting, wherever they are.
    if (!called && status() === 'finale') { called = true; for (const r of runs) r.at = Math.min(r.at, now + 5_000); }
    for (const r of runs) {
      if (r.over || r.at > now) continue;
      const step = r.run.next();
      if (step.done) r.over = true; else r.at = now + step.value * 1000;
    }
    if (status() === 'live' && (now / 1000) % 15 === 0) for (const c of engine.openStations()) busiest = Math.max(busiest, 4 * [...standing.values()].filter((id) => id === c.id).length);
  }

  const list = crews.map(squadOf);
  const events = engine.drain();
  const count = (type: string) => events.filter((e) => e.type === type).length;
  const minutes = passAt.filter((t) => t !== undefined).map((t) => Math.round((t - config.deploymentSec * 1000) / 60_000));
  // The same challenge paid twice, or the same QR code counted twice, would show here.
  const paid = events.filter((e) => e.type === 'mission.done' && 'squadId' in e.to && campus.missions.some((m) => m.id === e.data?.missionId)).map((e) => `${(e.to as { squadId: string }).squadId}/${e.data?.missionId}`);
  const solvedBy = list.map((s) => new Set(campus.missions.filter((m) => s.missions[m.id]?.status === 'done').map((m) => m.checkpointId)).size);
  const by = (source: string) => list.filter((s) => s.pass?.source === source).length;
  return {
    squads, players: squads * 4, matchMin: Math.round(engine.clock / 60_000), commands, refusals,
    passes: { earned: by('earned'), catchup: by('catchup'), host: by('host'), none: list.filter((s) => !s.pass).length },
    passMin: minutes.length ? { first: Math.min(...minutes), median: middle(minutes), last: Math.max(...minutes) } : null,
    stalled: solvedBy.filter((n) => n < config.passQrs / 2).length, late, finished: list.filter((s) => s.core?.stage === 'captured').length,
    challenges: { started: count('mission.start'), solved: solveSec.length, failed: count('mission.failed'), calledOff: count('mission.cancelled'), medianSec: Math.round(middle(solveSec)) },
    solvedPerSquad: { least: Math.min(...solvedBy), median: middle(solvedBy), most: Math.max(...solvedBy) },
    duplicates: paid.length - new Set(paid).size, busiest, waits,
  };
}

/** A campus on paper: every station that is only proposed counts as approved and open. */
export function asApproved(campus: Campus): Campus {
  const c = structuredClone(campus);
  for (const s of c.checkpoints) { s.enabled = true; s.approved = true; }
  for (const z of c.buildings.flatMap((b) => b.floors.flatMap((f) => f.zones))) if (z.kind === 'play') z.approved = true;
  if (c.review) c.review = { zones: true, stations: true, paths: true, capacity: true, core: true };
  return c;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { squads: { type: 'string', default: '25' }, waves: { type: 'string', default: '1' }, seeds: { type: 'string', default: '3' }, campus: { type: 'string' } } });
  const campus = values.campus ? asApproved(CampusSchema.parse((JSON.parse(readFileSync(values.campus, 'utf8')) as { campus: unknown }).campus)) : sampleCampus();
  console.log(`${campus.name}, ${campus.checkpoints.length} stations, assuming`, ASSUMED);
  for (let seed = 1; seed <= Number(values.seeds); seed++) console.log(`seed ${seed}`, rehearse({ squads: Number(values.squads), seed, campus, config: { ...siruseriConfig(), spawnWaves: Number(values.waves) } }));
}
