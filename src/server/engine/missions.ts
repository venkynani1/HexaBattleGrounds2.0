import { rate } from '../../shared/boards.ts';
import type { MissionDef } from '../../shared/campus.ts';
import type { Checkpoint } from '../../shared/campus.ts';
import { ROLE_INFO, SHOOTER } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import { limitSec } from '../../shared/plan.ts';
import { penalise } from './combat.ts';
import type { Engine } from './engine.ts';
import * as extras from './extras.ts';
import { checkPass, nameFor } from './hunt.ts';
import { seededRandom } from './ids.ts';
import { makePuzzle, normalise, solves } from './puzzles.ts';
import { must } from './state.ts';
import type { Player, Puzzle, Squad, SquadMission, Tally } from './state.ts';

/*
 * What happens when several things fall on the same moment is fixed, so that it never depends on who asks first:
 * an answer that arrives on its deadline still counts, a station closes exactly on time, and when a closure and a
 * deadline meet, the closure wins, because it costs the squad nothing.
 */

const TRY_GAP_MS = 3_000;

/** Slows down guessing: a short wait after each wrong answer, and a full minute after every fifth. */
export const lockAfter = (attempts: number): number => (attempts % 5 === 0 ? 60_000 : 5_000);

/** The time limit a squad gets. */
export const limitOf = (e: Engine, def: MissionDef): number => limitSec(def, e.state.config);

/** A squad's challenge: one from the campus map, or one that was made for this squad alone. */
export const defOf = (e: Engine, squad: Squad, id: string): MissionDef | undefined => squad.missions[id]?.own ?? e.mission(id);
/** Challenges without a station can be played from anywhere. */
export const anywhere = (def: MissionDef): boolean => def.checkpointId === '';

export function tally(e: Engine, id: string, key: keyof Tally, by = 1): void {
  const all = (e.state.tally ??= {});
  const t = (all[id] ??= { started: 0, solved: 0, timeout: 0, jammed: 0, cancelled: 0, wrong: 0, hints: 0, solveMs: 0 });
  t[key] += by;
}

/* ---------- Stations that close ---------- */

/** When challenges at a station end: with its zone, or for everybody with the finale. */
export const endsAt = (e: Engine, station: Checkpoint): number => {
  const finale = e.state.timeline?.finaleAt ?? Infinity;
  return Math.min(e.zoneClosesAt(e.zoneOf(station)) ?? finale, finale);
};

/** Stops of a courier route that are still ahead and can no longer be reached. */
const lostStops = (e: Engine, def: MissionDef, progress: number, needTime: boolean): Checkpoint[] =>
  def.route.slice(progress).flatMap((id, i) => {
    const stop = e.findStation(id);
    if (!stop) return [];
    const { walkSec, walkBufferSec } = e.state.config;
    const by = needTime ? e.clock + ((i + 1) * walkSec + walkBufferSec) * 1000 : e.clock;
    return e.stationOpen(stop) && endsAt(e, stop) >= by ? [] : [stop];
  });

/** Why a challenge cannot start now even with the whole squad standing there, or null when it can. */
export function startBlock(e: Engine, def: MissionDef, at = e.clock): 'closing' | 'route' | null {
  if (def.type === 'relay') return lostStops(e, def, 0, true).length ? 'route' : null;
  const station = e.findStation(def.checkpointId);
  if (!station) return null;
  return endsAt(e, station) - at < (limitOf(e, def) + e.state.config.walkBufferSec) * 1000 ? 'closing' : null;
}

/** Somewhere else to go: a place the squad knows, or else only a number, which gives nothing away. */
export function alternative(e: Engine, squad: Squad, not: string): string | null {
  const options = e.openStations().filter((c) => c.id !== not).flatMap((c) => {
    const { next, readyAt } = seriesAt(e, squad, c.id);
    return next && squad.missions[next.id]?.status !== 'active' && readyAt <= e.clock && !startBlock(e, next) ? [c] : [];
  });
  const known = options.filter((c) => nameFor(e, squad, c) === c.label);
  const best = (known.length ? known : options).toSorted((a, b) => endsAt(e, b) - endsAt(e, a) || e.qrNumber(a) - e.qrNumber(b))[0];
  return best ? nameFor(e, squad, best) : null;
}

const span = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`;
};

export function blockText(e: Engine, squad: Squad, def: MissionDef, block: 'closing' | 'route'): string {
  const elsewhere = alternative(e, squad, def.checkpointId);
  const instead = elsewhere ? ` Try ${elsewhere} instead` : '';
  if (block === 'route') return `This courier route has a stop that is closed or closes too soon.${instead}`;
  return `This station closes in ${span(endsAt(e, e.station(def.checkpointId)) - e.clock)}, and this challenge can take ${span(limitOf(e, def) * 1000)}. It would be cut short, so it cannot start.${instead}`;
}

/** Ends a challenge that can no longer be played. It costs nothing at all, and hints that were bought are paid back. */
export function cancel(e: Engine, squad: Squad, id: string, why: string): void {
  const m = squad.missions[id];
  const def = defOf(e, squad, id);
  delete squad.missions[id];
  (squad.cancelled ??= {})[id] = e.clock;
  if (m?.paid) e.score(squad, m.paid);
  tally(e, m?.own ? extras.kindOf(id) : id, 'cancelled');
  const back = m?.paid ? ` The ${m.paid} points you paid for hints are back.` : '';
  e.emit({ squadId: squad.id }, 'mission.cancelled', `“${def?.title ?? 'Your challenge'}” is cancelled: ${why}. You lose nothing.${back}`, 'warn', { missionId: id });
}

/** Call after anything closes. Whatever that made impossible is cancelled, and everyone in the squad hears why. */
export function cancelImpossible(e: Engine): void {
  for (const squad of Object.values(e.state.squads)) {
    for (const [id, m] of Object.entries(squad.missions)) {
      const def = defOf(e, squad, id);
      if (m.status !== 'active' || !def || anywhere(def)) continue;
      if (def.type === 'relay') {
        const [stop] = lostStops(e, def, m.progress, false);
        if (stop) cancel(e, squad, id, `${nameFor(e, squad, stop)}, a stop on this route, has closed`);
      } else if (!e.stationOpen(e.station(def.checkpointId))) cancel(e, squad, id, `${e.station(def.checkpointId).label} has closed`);
    }
  }
}

/* ---------- Playing them ---------- */

/** The challenges at one station as one squad sees them: a fixed order, one at a time, with a wait in between. */
export function seriesAt(e: Engine, squad: Squad, stationId: string): { defs: MissionDef[]; next: MissionDef | undefined; done: number; readyAt: number } {
  const defs = e.missionsAt(stationId);
  const of = (d: MissionDef) => squad.missions[d.id];
  // A courier route is walked while the squad does other things, so it does not hold up the rest.
  const left = defs.filter((d) => of(d)?.status !== 'done' && !(d.type === 'relay' && of(d)?.status === 'active'));
  return {
    defs,
    // One that cannot be finished any more must not stand in the way of one that can.
    next: left.find((d) => of(d)?.status === 'active') ?? left.find((d) => !startBlock(e, d)) ?? left[0],
    done: defs.filter((d) => of(d)?.status === 'done').length,
    readyAt: Math.max(0, ...defs.map((d) => of(d)?.retryAt ?? 0)),
  };
}

/** The same squad, station and attempt always get the same puzzle in one match, and no other squad gets it. */
export function draw(e: Engine, squad: Squad, id: string) {
  const attempts = (squad.attempts ??= {});
  attempts[id] = (attempts[id] ?? 0) + 1;
  return seededRandom(`${e.seed}/${squad.id}/${id}/${attempts[id]}`);
}

/** Starts the clock. Everything that can stop it must have been checked. */
export function open(e: Engine, squad: Squad, def: MissionDef, own: boolean): void {
  const limit = limitOf(e, def);
  squad.missions[def.id] = {
    status: 'active', puzzle: makePuzzle(def, draw(e, squad, def.id)), startedAt: e.clock, deadline: limit ? e.clock + limit * 1000 : null,
    attempts: 0, lockedUntil: 0, retryAt: null, hint: '', progress: 0, ...(own ? { own: def } : {}),
  };
  if (squad.cancelled) delete squad.cancelled[def.id];
  tally(e, own ? extras.kindOf(def.id) : def.id, 'started');
  // Nobody should have to scan again in the middle of a challenge.
  if (limit && !anywhere(def)) for (const member of e.present(squad.id, def.checkpointId)) member.presence!.until = Math.max(member.presence!.until, e.clock + limit * 1000);
}

export function start(e: Engine, p: Player, squad: Squad, missionId: string): unknown {
  e.requireActive(p);
  must(e.state.status === 'live', 'finale', 'Station missions are over. Head for the Shadow Core');
  const def = e.mission(missionId);
  must(def?.enabled, 'no_mission', 'That mission is not available');
  const here = e.requirePresence(p);
  must(here.station.id === def.checkpointId, 'not_here', `This mission starts at ${nameFor(e, squad, e.station(def.checkpointId))}`);
  const previous = squad.missions[def.id];
  must(!previous || previous.status === 'failed', 'already', previous?.status === 'done' ? 'Your squad has finished this mission' : 'This mission is already running');
  const series = seriesAt(e, squad, here.station.id);
  const block = startBlock(e, def);
  must(!block, 'closing', block ? blockText(e, squad, def, block) : '');
  must(series.next?.id === def.id, 'not_next', `Finish “${series.next?.title}” first`);
  must(series.readyAt <= e.clock, 'cooldown', 'This QR code is cooling down for your squad. Try another QR code, or come back in a little while');
  needSquad(e, squad, here.station.id, def.minPresent);

  open(e, squad, def, false);
  e.emit({ squadId: squad.id }, 'mission.start', `${p.name} started “${def.title}”`);
  return { note: 'Mission started' };
}

export function needSquad(e: Engine, squad: Squad, stationId: string, wanted: number): void {
  const present = e.present(squad.id, stationId).length;
  const needed = e.minPresent(squad.id, wanted);
  must(present >= needed, 'need_squad', `${needed} squad members must check in here. ${present} so far`);
}

export function submit(e: Engine, p: Player, squad: Squad, missionId: string, answer: string): unknown {
  e.requireActive(p);
  const def = defOf(e, squad, missionId);
  must(e.state.status === 'live' || (def && anywhere(def)), 'finale', 'Station missions are over. Head for the Shadow Core');
  const m = squad.missions[missionId];
  must(m || !squad.cancelled?.[missionId], 'cancelled', 'This challenge was cancelled because its station closed. You lost nothing. Pick another one');
  must(def && m?.status === 'active' && m.puzzle, 'not_running', 'That mission is not running');
  if (!anywhere(def)) {
    const here = e.requirePresence(p);
    must(here.station.id === def.checkpointId, 'not_here', `Enter the answer at ${nameFor(e, squad, e.station(def.checkpointId))}`);
  }
  must(m.lockedUntil <= e.clock, 'locked', 'Wait a moment before trying again');
  const { puzzle } = m;

  must(maySubmit(e, p, squad, puzzle.submitRole), 'wrong_role', `${ROLE_INFO[puzzle.submitRole ?? 'decoder'].name} enters this answer`);
  if (puzzle.board?.kind === 'breaker') return tryCode(e, p, squad, def, m, puzzle, normalise(answer));
  if (!solves(puzzle, answer)) {
    tally(e, m.own ? extras.kindOf(def.id) : def.id, 'wrong');
    return wrong(e, p, m, Boolean(m.own));
  }
  return { note: complete(e, squad, def, m, p), correct: true };
}

export const maySubmit = (e: Engine, p: Player, squad: Squad, role: Role | null): boolean =>
  role === null || p.role === role || e.roleAbsent(squad.id, role);

/** A try at the code always tells the squad something, so it costs a try and a short wait, not a long lock. */
function tryCode(e: Engine, p: Player, squad: Squad, def: MissionDef, m: SquadMission, puzzle: Puzzle, code: string): unknown {
  const { board } = puzzle;
  must(board?.kind === 'breaker' && code.length === board.slots && [...code].every((c) => c >= '1' && c <= String(board.digits)), 'bad_code', 'Fill every slot first');
  if (code === puzzle.answers[0]) return { note: complete(e, squad, def, m, p), correct: true };
  const result = { code, ...rate(puzzle.answers[0]!, code) };
  m.tries = [...(m.tries ?? []), result];
  m.attempts += 1;
  m.lockedUntil = e.clock + TRY_GAP_MS;
  const left = board.tries - m.tries.length;
  if (left === 0) {
    fail(e, squad, def, m, 'jammed', e.clock);
    return { note: 'That was the last try. The lock has jammed', correct: false };
  }
  return { note: `${result.exact} in place, ${result.near} in the wrong place. ${left} ${left === 1 ? 'try' : 'tries'} left`, correct: false };
}

/** Also used for the Shadow Core, which locks and hurts the same way. */
export function wrong(e: Engine, p: Player, m: { attempts: number; lockedUntil: number }, harmless = false): unknown {
  m.attempts += 1;
  const wait = lockAfter(m.attempts);
  m.lockedUntil = e.clock + wait;
  const lost = harmless ? 0 : penalise(e, p, e.state.config.wrongDamage);
  return { note: `Not right.${lost ? ` You lose ${lost} HP.` : ''} Try again in ${wait / 1000} seconds`, correct: false };
}

function complete(e: Engine, squad: Squad, def: MissionDef, m: SquadMission, p: Player | null): string {
  const key = m.own ? extras.kindOf(def.id) : def.id;
  tally(e, key, 'solved');
  tally(e, key, 'solveMs', e.clock - m.startedAt);
  for (const member of e.members(squad.id)) member.stats.missions += 1;
  if (m.own) return extras.solved(e, squad, def);
  const doubled = e.state.events.some((ev) => ev.kind === 'double_points' && ev.until > e.clock);
  const points = def.points * (doubled ? 2 : 1);
  m.status = 'done';
  m.retryAt = e.clock + e.state.config.challengeCooldownSec * 1000;
  m.puzzle = null;
  m.deadline = null;
  e.score(squad, points);
  // Clearing a mission also resupplies the people who were there to do it.
  for (const member of e.present(squad.id, def.checkpointId)) {
    member.hp = Math.min(e.state.config.maxHp, member.hp + 20);
    if (member.role === SHOOTER) member.ammo = e.state.config.ammo;
  }
  const note = `“${def.title}” complete. +${points}${doubled ? ' (double points)' : ''}`;
  e.emit({ squadId: squad.id }, 'mission.done', note, 'good', { missionId: def.id, points, playerId: p?.id });
  checkPass(e, squad);
  return note;
}

function fail(e: Engine, squad: Squad, def: MissionDef, m: SquadMission, how: 'timeout' | 'jammed', at: number): void {
  tally(e, m.own ? extras.kindOf(def.id) : def.id, how);
  const text = `${how === 'timeout' ? 'Time ran out on' : 'The lock jammed on'} “${def.title}”`;
  if (m.own) { extras.failed(e, squad, def, text, at); return; }
  m.status = 'failed';
  m.puzzle = null;
  m.deadline = null;
  m.retryAt = at + e.state.config.challengeCooldownSec * 1000;
  e.emit({ squadId: squad.id }, 'mission.failed', `${text}. You get a new one after the cooldown`, 'bad');
  for (const member of e.members(squad.id)) penalise(e, member, e.state.config.failDamage);
}

/** Fails what ran out of time before `now`. A closure calls it first, so that a late tick cannot mix up what came first. */
export function expireMissions(e: Engine, now = e.clock): void {
  for (const squad of Object.values(e.state.squads)) {
    for (const [id, m] of Object.entries(squad.missions)) {
      if (m.status !== 'active' || m.deadline === null || m.deadline >= now) continue;
      const def = defOf(e, squad, id);
      if (def) fail(e, squad, def, m, 'timeout', m.deadline);
      else delete squad.missions[id];
    }
  }
}

/** Moves courier routes forward when anyone in the squad checks in at the next stop. */
export function advanceRelays(e: Engine, squad: Squad, stationId: string): string[] {
  const notes: string[] = [];
  for (const [id, m] of Object.entries(squad.missions)) {
    const def = e.mission(id);
    if (m.status !== 'active' || def?.type !== 'relay' || def.route[m.progress] !== stationId) continue;
    m.progress += 1;
    if (m.progress < def.route.length) notes.push(`“${def.title}”: stop ${m.progress} of ${def.route.length}`);
    else notes.push(complete(e, squad, def, m, null));
  }
  return notes;
}
