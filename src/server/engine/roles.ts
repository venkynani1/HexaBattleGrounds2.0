import { ORDER_INFO } from '../../shared/constants.ts';
import type { Order } from '../../shared/constants.ts';
import type { Engine } from './engine.ts';
import { kindOf } from './extras.ts';
import { knows, nameFor } from './hunt.ts';
import { tally } from './missions.ts';
import { matches, normalise, soloPuzzle } from './puzzles.ts';
import { must } from './state.ts';
import type { Player, Puzzle, Squad } from './state.ts';

/* What each role can do beyond shooting, healing and pulsing, which live in combat.ts. */

const ORDER_GAP_MS = 5_000;
/** More than this and a hint would be the answer. */
const MAX_HINTS = 2;

/* ---------- The Boss: orders and hints ---------- */

export function giveOrder(e: Engine, p: Player, squad: Squad, order: Order): unknown {
  e.requireRoleOrStandIn(p, 'gunner');
  e.requireActive(p);
  must(!squad.order || e.clock - squad.order.at >= ORDER_GAP_MS, 'too_soon', 'Give the squad a moment to read the last order');
  let text = ORDER_INFO[order];
  if (order === 'target') {
    must(squad.marked, 'no_target', 'The Stalker has not marked a target yet');
    text = `Go to ${nameFor(e, squad, e.station(squad.marked))}`;
  }
  if (order === 'regroup') text = `Regroup at ${e.requirePresence(p).station.label}`;
  squad.order = { order, text, by: p.name, at: e.clock };
  e.emit({ squadId: squad.id }, 'order', `${p.name}: ${text}`, 'warn', { playerId: p.id, order });
  return { note: 'Order sent' };
}

interface Hinted { puzzle: Puzzle | null; hint?: string; hints?: number }

export function hintsLeft(m: Hinted): number {
  const written = m.puzzle?.hints;
  const answer = normalise(m.puzzle?.answers[0] ?? '');
  // Matches saved by the first version kept only the text of the hint.
  const used = m.hints ?? (m.hint ? 1 : 0);
  return Math.max(0, Math.min(MAX_HINTS, written ? written.length : [...answer].length - 1) - used);
}

function hintTarget(squad: Squad, missionId?: string): Hinted {
  if (missionId) {
    const m = squad.missions[missionId];
    must(m?.status === 'active' && m.puzzle?.answers.length, 'no_mission', 'Open a code mission first');
    return m;
  }
  if (squad.core && squad.core.stage !== 'captured') {
    must(squad.core.stage !== 'sync', 'no_mission', 'There is nothing to decode yet');
    return squad.core;
  }
  const open = Object.values(squad.missions).filter((m) => m.status === 'active' && m.puzzle?.answers.length);
  const m = open.find((x) => hintsLeft(x) > 0) ?? open[0];
  must(m, 'no_mission', 'Open a code mission first');
  return m;
}

/** Shows the next hint: one written with the puzzle, or for the Game Master's own questions one more letter. */
export function revealHint(squad: Squad, missionId?: string): string {
  const m = hintTarget(squad, missionId);
  must(hintsLeft(m) > 0, 'no_hint', 'There are no more hints for this one');
  m.hints = (m.hints ?? (m.hint ? 1 : 0)) + 1;
  const { hints, answers } = m.puzzle!;
  m.hint = hints ? hints.slice(0, m.hints).join(' ')
    : `The answer looks like this: ${[...normalise(answers[0]!)].map((c, i) => (i < m.hints! ? c : '_')).join(' ')}`;
  return m.hint;
}

export function buyHint(e: Engine, p: Player, squad: Squad, missionId?: string): unknown {
  e.requireRoleOrStandIn(p, 'gunner');
  e.requireActive(p);
  const cost = e.state.config.points.hint;
  must(squad.score >= cost, 'low_score', `A hint costs ${cost} points. Your squad has ${squad.score}`);
  const m = hintTarget(squad, missionId);
  const note = revealHint(squad, missionId);
  if (m !== squad.core) {
    const [id, mission] = Object.entries(squad.missions).find(([, x]) => x === m)!;
    mission.paid = (mission.paid ?? 0) + cost;
    tally(e, mission.own ? kindOf(id) : id, 'hints');
  }
  e.score(squad, -cost);
  e.emit({ squadId: squad.id }, 'hint', `${p.name} bought a hint for ${cost} points. ${note}`, 'warn', { playerId: p.id, missionId, cost });
  return { note };
}

/* ---------- The Stalker: a target for the whole squad ---------- */

export function markTarget(e: Engine, p: Player, squad: Squad, stationId: string | null): unknown {
  e.requireRoleOrStandIn(p, 'scout');
  e.requireActive(p);
  if (stationId === null) {
    squad.marked = null;
    return { note: 'Target cleared' };
  }
  const station = e.station(stationId);
  must(knows(e, squad, station) || squad.clues?.includes(station.id), 'no_station', 'Find a clue to that QR code first');
  const name = nameFor(e, squad, station);
  must(e.stationOpen(station), 'closed', `${name} is closed`);
  must(squad.marked !== station.id, 'already', `${name} is already the target`);
  squad.marked = station.id;
  e.emit({ squadId: squad.id }, 'mark', `${p.name} marked ${name}`, 'info', { playerId: p.id, stationId });
  return { note: `${name} is marked for the squad` };
}

/* ---------- The Hacker: past the lock after a wrong answer ---------- */

export function overrideLocks(e: Engine, p: Player, squad: Squad): unknown {
  e.requireRole(p, 'decoder');
  e.requireActive(p);
  must(p.skillAt <= e.clock, 'cooldown', 'Your override is recharging');
  const locks: { lockedUntil: number }[] = [
    ...Object.values(squad.missions).filter((m) => m.status === 'active'), ...Object.values(squad.broadcasts), ...(squad.core ? [squad.core] : []),
  ].filter((x) => x.lockedUntil > e.clock);
  must(locks.length, 'no_lock', 'Nothing is locked right now');
  for (const lock of locks) lock.lockedUntil = 0;
  p.skillAt = e.clock + e.state.config.overrideCooldownSec * 1000;
  e.emit({ squadId: squad.id }, 'override', `${p.name} overrode the lock. Answer again now`, 'good', { playerId: p.id });
  return { note: 'Lock overridden' };
}

/* ---------- The Clutch: recovery missions ---------- */

export function startSupport(e: Engine, p: Player, squad: Squad): unknown {
  e.requireRoleOrStandIn(p, 'medic');
  e.requireActive(p);
  e.requirePresence(p);
  const support = (squad.support ??= { puzzle: null, retryAt: 0, readyAt: 0 });
  must(!support.puzzle, 'already', 'A recovery mission is already running');
  must(support.readyAt <= e.clock, 'cooldown', 'The next recovery mission is not ready yet');
  support.puzzle = soloPuzzle(e.random, true);
  support.retryAt = 0;
  e.emit({ squadId: squad.id }, 'support.start', `${p.name} started a recovery mission at ${e.requirePresence(p).station.label}. Be there to be healed`, 'info', { playerId: p.id });
  return { note: 'Recovery mission started' };
}

export function submitSupport(e: Engine, p: Player, squad: Squad, answer: string): unknown {
  e.requireRoleOrStandIn(p, 'medic');
  e.requireActive(p);
  const here = e.requirePresence(p);
  const { support } = squad;
  must(support?.puzzle, 'not_running', 'Start a recovery mission first');
  must(support.retryAt <= e.clock, 'locked', 'Wait a moment before trying again');
  if (!matches([support.puzzle.answer], answer)) {
    support.puzzle = soloPuzzle(e.random, true);
    support.retryAt = e.clock + 8_000;
    return { note: 'Not right. Here is another one', correct: false };
  }
  const { maxHp, supportHeal, supportCooldownSec } = e.state.config;
  let healed = 0;
  for (const m of e.members(squad.id)) {
    if (m.hp <= 0 || e.presence(m)?.zone.id !== here.zone.id) continue;
    const before = m.hp;
    m.hp = Math.min(maxHp, m.hp + supportHeal);
    healed += m.hp - before;
  }
  p.stats.healed += healed;
  const found = e.giveItem(squad, 'medkit');
  support.puzzle = null;
  support.readyAt = e.clock + supportCooldownSec * 1000;
  const note = `Recovery mission complete. ${healed} HP restored${found ? ' and a medkit found' : ''}`;
  e.emit({ squadId: squad.id }, 'support.done', note, 'good', { playerId: p.id, healed });
  return { note, correct: true };
}
