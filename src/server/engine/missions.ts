import { rate } from '../../shared/boards.ts';
import type { MissionDef } from '../../shared/campus.ts';
import { MISSION_INFO, ROLE_INFO, SHOOTER } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import { penalise } from './combat.ts';
import type { Engine } from './engine.ts';
import { checkPass } from './hunt.ts';
import { makePuzzle, normalise, solves } from './puzzles.ts';
import { must } from './state.ts';
import type { Player, Puzzle, Squad, SquadMission } from './state.ts';

const TRY_GAP_MS = 3_000;

/** Slows down guessing: a short wait after each wrong answer, and a full minute after every fifth. */
export const lockAfter = (attempts: number): number => (attempts % 5 === 0 ? 60_000 : 5_000);

/** The time limit a squad gets. */
export const limitOf = (def: MissionDef): number => def.timeLimitSec || MISSION_INFO[def.type].limitSec;

/** The challenges at one station as one squad sees them: a fixed order, one at a time, with a wait in between. */
export function seriesAt(e: Engine, squad: Squad, stationId: string): { defs: MissionDef[]; next: MissionDef | undefined; done: number; readyAt: number } {
  const defs = e.content.campus.missions.filter((m) => m.enabled && m.checkpointId === stationId);
  const of = (d: MissionDef) => squad.missions[d.id];
  return {
    defs,
    // A courier route is walked while the squad does other things, so it does not hold up the rest.
    next: defs.find((d) => of(d)?.status !== 'done' && !(d.type === 'relay' && of(d)?.status === 'active')),
    done: defs.filter((d) => of(d)?.status === 'done').length,
    readyAt: Math.max(0, ...defs.map((d) => of(d)?.retryAt ?? 0)),
  };
}

export function start(e: Engine, p: Player, squad: Squad, missionId: string): unknown {
  e.requireActive(p);
  must(e.state.status === 'live', 'finale', 'Station missions are over. Head for the Shadow Core');
  const def = e.mission(missionId);
  must(def?.enabled, 'no_mission', 'That mission is not available');
  const here = e.requirePresence(p);
  must(here.station.id === def.checkpointId, 'not_here', `This mission starts at ${e.station(def.checkpointId).label}`);
  const previous = squad.missions[def.id];
  must(!previous || previous.status === 'failed', 'already', previous?.status === 'done' ? 'Your squad has finished this mission' : 'This mission is already running');
  const series = seriesAt(e, squad, here.station.id);
  must(series.next?.id === def.id, 'not_next', `Finish “${series.next?.title}” first`);
  must(series.readyAt <= e.clock, 'cooldown', 'This QR code is cooling down for your squad. Come back in a little while');
  const present = e.present(squad.id, here.station.id).length;
  const needed = e.minPresent(squad.id, def.minPresent);
  must(present >= needed, 'need_squad', `${needed} squad members must check in here. ${present} so far`);

  const limit = limitOf(def);
  squad.missions[def.id] = {
    status: 'active', puzzle: makePuzzle(def, e.random), startedAt: e.clock, deadline: limit ? e.clock + limit * 1000 : null,
    attempts: 0, lockedUntil: 0, retryAt: null, hint: '', progress: 0,
  };
  // Nobody should have to scan again in the middle of a challenge.
  if (limit) for (const member of e.present(squad.id, here.station.id)) member.presence!.until = Math.max(member.presence!.until, e.clock + limit * 1000);
  e.emit({ squadId: squad.id }, 'mission.start', `${p.name} started “${def.title}”`);
  return { note: 'Mission started' };
}

export function submit(e: Engine, p: Player, squad: Squad, missionId: string, answer: string): unknown {
  e.requireActive(p);
  must(e.state.status === 'live', 'finale', 'Station missions are over. Head for the Shadow Core');
  const def = e.mission(missionId);
  const m = squad.missions[missionId];
  must(def && m?.status === 'active' && m.puzzle, 'not_running', 'That mission is not running');
  const here = e.requirePresence(p);
  must(here.station.id === def.checkpointId, 'not_here', `Enter the answer at ${e.station(def.checkpointId).label}`);
  must(m.lockedUntil <= e.clock, 'locked', 'Wait a moment before trying again');
  const { puzzle } = m;

  must(maySubmit(e, p, squad, puzzle.submitRole), 'wrong_role', `${ROLE_INFO[puzzle.submitRole ?? 'decoder'].name} enters this answer`);
  if (puzzle.board?.kind === 'breaker') return tryCode(e, p, squad, def, m, puzzle, normalise(answer));
  if (!solves(puzzle, answer)) return wrong(e, p, m);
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
    fail(e, squad, def.id, m, 'The lock jammed on');
    return { note: 'That was the last try. The lock has jammed', correct: false };
  }
  return { note: `${result.exact} in place, ${result.near} in the wrong place. ${left} ${left === 1 ? 'try' : 'tries'} left`, correct: false };
}

/** Also used for the Shadow Core, which locks and hurts the same way. */
export function wrong(e: Engine, p: Player, m: { attempts: number; lockedUntil: number }): unknown {
  m.attempts += 1;
  const wait = lockAfter(m.attempts);
  m.lockedUntil = e.clock + wait;
  const lost = penalise(e, p, e.state.config.wrongDamage);
  return { note: `Not right.${lost ? ` You lose ${lost} HP.` : ''} Try again in ${wait / 1000} seconds`, correct: false };
}

function complete(e: Engine, squad: Squad, def: MissionDef, m: SquadMission, p: Player | null): string {
  const doubled = e.state.events.some((ev) => ev.kind === 'double_points' && ev.until > e.clock);
  const points = def.points * (doubled ? 2 : 1);
  m.status = 'done';
  m.retryAt = e.clock + e.state.config.challengeCooldownSec * 1000;
  m.puzzle = null;
  m.deadline = null;
  e.score(squad, points);
  for (const member of e.members(squad.id)) member.stats.missions += 1;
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

function fail(e: Engine, squad: Squad, id: string, m: SquadMission, how: string): void {
  m.status = 'failed';
  m.puzzle = null;
  m.deadline = null;
  m.retryAt = e.clock + e.state.config.challengeCooldownSec * 1000;
  e.emit({ squadId: squad.id }, 'mission.failed', `${how} “${e.mission(id)?.title ?? 'a mission'}”. You get a new one after the cooldown`, 'bad');
  for (const member of e.members(squad.id)) penalise(e, member, e.state.config.failDamage);
}

export function expireMissions(e: Engine): void {
  for (const squad of Object.values(e.state.squads)) {
    for (const [id, m] of Object.entries(squad.missions)) {
      if (m.status !== 'active' || m.deadline === null || m.deadline > e.clock) continue;
      fail(e, squad, id, m, 'Time ran out on');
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
