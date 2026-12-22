import type { MissionDef } from '../../shared/campus.ts';
import { ROLES, ROLE_INFO } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { Engine } from './engine.ts';
import { makePuzzle, matches } from './puzzles.ts';
import { must } from './state.ts';
import type { Player, Squad, SquadMission } from './state.ts';

const RETRY_AFTER_FAILURE_MS = 120_000;

/** Slows down guessing: a short wait after each wrong answer, and a full minute after every fifth. */
export const lockAfter = (attempts: number): number => (attempts % 5 === 0 ? 60_000 : 5_000);

/** The time limit a squad gets. Switchboard missions always have one. */
export const limitOf = (def: MissionDef): number => def.timeLimitSec || (def.type === 'timed' ? 90 : 0);

export function start(e: Engine, p: Player, squad: Squad, missionId: string): unknown {
  e.requireActive(p);
  must(e.state.status === 'live', 'finale', 'Station missions are over. Head for the Shadow Core');
  const def = e.mission(missionId);
  must(def?.enabled, 'no_mission', 'That mission is not available');
  const here = e.requirePresence(p);
  must(here.station.id === def.checkpointId, 'not_here', `This mission starts at ${e.station(def.checkpointId).label}`);
  const previous = squad.missions[def.id];
  must(!previous || previous.status === 'failed', 'already', previous?.status === 'done' ? 'Your squad has finished this mission' : 'This mission is already running');
  must((previous?.retryAt ?? 0) <= e.clock, 'retry_later', 'Wait a little before trying this mission again');
  const present = e.present(squad.id, here.station.id).length;
  const needed = e.minPresent(squad.id, def.minPresent);
  must(present >= needed, 'need_squad', `${needed} squad members must check in here. ${present} so far`);

  const limit = limitOf(def);
  squad.missions[def.id] = {
    status: 'active', puzzle: makePuzzle(def, e.random), startedAt: e.clock, deadline: limit ? e.clock + limit * 1000 : null,
    attempts: 0, lockedUntil: 0, retryAt: null, hint: '', solvedRoles: [], progress: 0,
  };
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

  if (puzzle.roleAnswers) {
    // An absent teammate's task can be picked up by anyone, once their own is done.
    const open = ROLES.filter((r) => !m.solvedRoles.includes(r));
    const task = open.includes(p.role) ? p.role : open.find((r) => e.roleAbsent(squad.id, r));
    must(task, 'done', 'Your task is done. Help your teammates with theirs');
    if (!matches([puzzle.roleAnswers[task]], answer)) return wrong(e, m);
    m.solvedRoles.push(task);
    if (m.solvedRoles.length < ROLES.length) {
      e.emit({ squadId: squad.id }, 'mission.part', `${p.name} finished the ${ROLE_INFO[task].name} task`, 'good');
      return { note: 'Correct', correct: true };
    }
  } else {
    must(maySubmit(e, p, squad, puzzle.submitRole), 'wrong_role', `The ${ROLE_INFO[puzzle.submitRole ?? 'decoder'].name} enters this answer`);
    if (!matches(puzzle.answers, answer)) return wrong(e, m);
  }
  return { note: complete(e, squad, def, m, p), correct: true };
}

export const maySubmit = (e: Engine, p: Player, squad: Squad, role: Role | null): boolean =>
  role === null || p.role === role || e.roleAbsent(squad.id, role);

function wrong(e: Engine, m: SquadMission): unknown {
  m.attempts += 1;
  const wait = lockAfter(m.attempts);
  m.lockedUntil = e.clock + wait;
  return { note: `Not right. Try again in ${wait / 1000} seconds`, correct: false };
}

function complete(e: Engine, squad: Squad, def: MissionDef, m: SquadMission, p: Player | null): string {
  const doubled = e.state.events.some((ev) => ev.kind === 'double_points' && ev.until > e.clock);
  const points = def.points * (doubled ? 2 : 1);
  m.status = 'done';
  m.puzzle = null;
  m.deadline = null;
  e.score(squad, points);
  for (const member of e.members(squad.id)) member.stats.missions += 1;
  // Clearing a mission also resupplies the people who were there to do it.
  for (const member of e.present(squad.id, def.checkpointId)) {
    member.hp = Math.min(e.state.config.maxHp, member.hp + 20);
    if (member.role === 'gunner') member.ammo = e.state.config.ammo;
  }
  const note = `“${def.title}” complete. +${points}${doubled ? ' (double points)' : ''}`;
  e.emit({ squadId: squad.id }, 'mission.done', note, 'good', { missionId: def.id, points, playerId: p?.id });
  return note;
}

export function expireMissions(e: Engine): void {
  for (const squad of Object.values(e.state.squads)) {
    for (const [id, m] of Object.entries(squad.missions)) {
      if (m.status !== 'active' || m.deadline === null || m.deadline > e.clock) continue;
      m.status = 'failed';
      m.puzzle = null;
      m.deadline = null;
      m.retryAt = e.clock + RETRY_AFTER_FAILURE_MS;
      e.emit({ squadId: squad.id }, 'mission.failed', `Time ran out on “${e.mission(id)?.title ?? 'a mission'}”. You can retry in two minutes`, 'bad');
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

export function revealHint(squad: Squad, missionId?: string): string {
  const m = missionId ? squad.missions[missionId] : Object.values(squad.missions).find((x) => x.status === 'active' && x.puzzle?.answers.length && !x.hint);
  must(m?.status === 'active' && m.puzzle?.answers[0], 'no_mission', 'Open a code mission first');
  must(!m.hint, 'has_hint', 'You already have a hint for this mission');
  m.hint = `The answer starts with ${m.puzzle.answers[0][0]!.toUpperCase()}`;
  return m.hint;
}
