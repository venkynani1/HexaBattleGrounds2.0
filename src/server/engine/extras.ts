import type { MissionDef } from '../../shared/campus.ts';
import { EVENT_MISSION } from '../../shared/constants.ts';
import type { MissionType } from '../../shared/constants.ts';
import type { Engine } from './engine.ts';
import { solvedEvent } from './events.ts';
import { checkPass, credit } from './hunt.ts';
import { pick, seededRandom } from './ids.ts';
import { limitOf, needSquad, open, seriesAt } from './missions.ts';
import { outlook } from './outlook.ts';
import { must } from './state.ts';
import type { Player, Squad } from './state.ts';

/* Challenges that belong to no station on the map: catch-ups, the side mission and coded transmissions. */

export const CATCH_UP = 'catchup';
export const SIDE = 'side';
/** What they are counted under in the statistics. */
export const kindOf = (id: string): string => (id.startsWith(EVENT_MISSION) ? 'event' : id);

const TYPES: MissionType[] = ['cages', 'mines', 'blueprint', 'guards', 'rotor', 'gates', 'liars', 'getaway', 'laser', 'breaker'];

export function makeDef(e: Engine, squad: Squad, id: string, over: Partial<MissionDef> & Pick<MissionDef, 'title' | 'brief'>): MissionDef {
  const tries = squad.attempts?.[id] ?? 0;
  // Never the same kind twice in a row.
  const type = TYPES[(TYPES.indexOf(pick(seededRandom(`${e.seed}/${squad.id}/${id}/kind`), TYPES)) + tries * 3) % TYPES.length]!;
  return { id, checkpointId: '', type, points: 0, minPresent: 1, timeLimitSec: 0, difficulty: 2, enabled: true, question: '', answers: [], route: [], ...over };
}

/* ---------- Catch-ups ---------- */

/** How many missing QR codes a squad may still make up. Only what can no longer be earned the normal way counts. */
export function catchUpLeft(e: Engine, squad: Squad): number {
  const { config, status } = e.state;
  if (!config.hunt || !config.catchUp || status !== 'live' || squad.pass) return 0;
  const o = outlook(e, squad);
  return Math.max(0, o.needed - o.solved - o.credits - o.remaining);
}

export function startCatchUp(e: Engine, p: Player, squad: Squad): unknown {
  e.requireActive(p);
  must(e.state.status === 'live', 'finale', 'Catch-up challenges end with the finale');
  must(e.state.config.catchUp, 'off', 'This match has no catch-up challenges');
  const here = e.requirePresence(p);
  must(!squad.missions[CATCH_UP], 'already', 'A catch-up challenge is already running');
  must(catchUpLeft(e, squad) > 0, 'not_needed', 'Your squad can still earn the pass with the QR codes that are open');
  const state = (squad.catchup ??= { credits: 0, attempts: 0, readyAt: 0 });
  must(state.readyAt <= e.clock, 'cooldown', 'The next catch-up challenge is not ready yet');
  must(!seriesAt(e, squad, here.station.id).defs.some((d) => d.type !== 'relay' && squad.missions[d.id]?.status === 'active'), 'busy', 'Finish the challenge you have open here first');
  // As hard as what the squad missed: the middle of the campus's own challenges.
  const levels = e.content.campus.missions.filter((m) => m.enabled && m.type !== 'relay' && m.type !== 'question').map((m) => m.difficulty).sort((a, b) => a - b);
  const def = makeDef(e, squad, CATCH_UP, {
    checkpointId: here.station.id, difficulty: levels[Math.floor(levels.length / 2)] ?? 2, minPresent: 3,
    title: 'Catch-up challenge', brief: 'Makes up for one QR code that closed before you could solve it. It counts towards the pass and scores no points.',
  });
  must((e.zoneClosesAt(here.zone) ?? e.state.timeline!.finaleAt) - e.clock >= (limitOf(e, def) + e.state.config.walkBufferSec) * 1000, 'closing', 'There is not enough time left at this station. Try one that stays open longer');
  needSquad(e, squad, here.station.id, def.minPresent);
  state.attempts += 1;
  open(e, squad, def, true);
  e.emit({ squadId: squad.id }, 'mission.start', `${p.name} started a catch-up challenge`);
  return { note: 'Catch-up challenge started' };
}

/* ---------- The side mission ---------- */

export const sideOpen = (e: Engine, squad: Squad): boolean =>
  e.state.config.hunt && e.state.config.sideMission && e.state.status === 'finale' && Boolean(e.state.challengeAt) && !squad.core && !squad.side?.done;

export function startSide(e: Engine, p: Player, squad: Squad): unknown {
  e.requireActive(p);
  must(sideOpen(e, squad), 'no_side', 'There is no side mission for your squad now');
  must(!squad.missions[SIDE], 'already', 'The side mission is already running');
  const side = (squad.side ??= { done: false, attempts: 0, readyAt: 0 });
  must(side.readyAt <= e.clock, 'cooldown', 'The next try is not ready yet');
  const def = makeDef(e, squad, SIDE, {
    points: e.state.config.points.side, title: 'Side mission', brief: 'You are not in the final challenge, but this still scores. Stay where you are and solve it together.',
  });
  must(e.state.timeline!.endAt - e.clock > limitOf(e, def) * 1000, 'closing', 'The match ends too soon for a side mission');
  side.attempts += 1;
  open(e, squad, def, true);
  e.emit({ squadId: squad.id }, 'mission.start', `${p.name} started the side mission`);
  return { note: 'Side mission started' };
}

/* ---------- Results ---------- */

export function solved(e: Engine, squad: Squad, def: MissionDef): string {
  delete squad.missions[def.id];
  if (def.id === CATCH_UP) {
    const note = credit(e, squad);
    checkPass(e, squad);
    return note;
  }
  if (def.id === SIDE) {
    squad.side!.done = true;
    e.score(squad, def.points);
    const note = `Side mission complete. +${def.points}`;
    e.emit({ squadId: squad.id }, 'mission.done', note, 'good', { missionId: def.id, points: def.points });
    return note;
  }
  return solvedEvent(e, squad, def.id.slice(EVENT_MISSION.length));
}

/** None of these cost health: a squad that needs a catch-up is behind already. */
export function failed(e: Engine, squad: Squad, def: MissionDef, text: string, at: number): void {
  delete squad.missions[def.id];
  const readyAt = at + e.state.config.challengeCooldownSec * 1000;
  if (def.id === CATCH_UP) squad.catchup!.readyAt = readyAt;
  if (def.id === SIDE) squad.side!.readyAt = readyAt;
  e.emit({ squadId: squad.id }, 'mission.failed', def.id.startsWith(EVENT_MISSION) ? text : `${text}. You get a new one after the cooldown`, 'bad');
}
