import { ITEMS, ITEM_INFO, ROLE_INFO, WORLD_EVENT_INFO } from '../../shared/constants.ts';
import type { ItemKind, WorldEventKind } from '../../shared/constants.ts';
import type { Engine } from './engine.ts';
import { assignCore, assignSpawns } from './crowd.ts';
import { endAll, surprise } from './events.ts';
import { challengeDue, nameFor, publicName, startChallenge } from './hunt.ts';
import { newId, pick } from './ids.ts';
import type { Random } from './ids.ts';
import { cancel, cancelImpossible, expireMissions, maySubmit, wrong } from './missions.ts';
import { makePuzzle, matches, soloPuzzle, solves } from './puzzles.ts';
import { closingNumbers } from './radar.ts';
import { must } from './state.ts';
import type { Player, Squad, SquadCore } from './state.ts';

/* ---------- Phases and contraction ---------- */

export function advanceTimeline(e: Engine): void {
  const s = e.state;
  const t = s.timeline!;
  if (s.status === 'deploy' && e.clock >= t.liveAt) {
    s.status = 'live';
    e.emit({ all: true }, 'live', 'The operation is live', 'warn');
  }
  if (s.status === 'live') {
    for (const ring of t.rings) {
      if (!ring.closed && e.clock >= ring.at) {
        // Whatever ran out before the zone closed did so at an open station.
        expireMissions(e, ring.at);
        ring.closed = true;
        ring.warned = true;
        clearClosedPresence(e);
        cancelImpossible(e);
        e.emit({ all: true }, 'ring', `The safe zone has shrunk. ${closingNames(e, ring.number)} closed`, 'bad');
      } else if (!ring.warned && e.clock >= ring.at - s.config.ringWarningSec * 1000) {
        ring.warned = true;
        const names = closingNames(e, ring.number);
        e.emit({ all: true }, 'ring.warning', `The safe zone is about to shrink. ${names} will close. No need to rush`, 'warn');
      }
    }
    if (e.clock >= t.finaleAt) { expireMissions(e, t.finaleAt); beginFinale(e); }
  }
  const due = challengeDue(e);
  if (due !== null && e.clock >= due) startChallenge(e);
  if (s.status === 'finale' && e.clock >= t.endAt) endMatch(e);
}

function closingNames(e: Engine, ring: number): string {
  if (e.state.config.hunt) {
    const numbers = closingNumbers(e, ring);
    return numbers.length ? `QR ${numbers.join(', ')}` : 'No QR codes';
  }
  const names = e.zones().filter((z) => z.kind === 'play' && z.closesAtRing === ring).map((z) => z.name);
  return names.length ? names.join(', ') : 'No zones';
}

export function shiftTimeline(e: Engine, by: number): void {
  const t = e.state.timeline!;
  t.liveAt += by;
  for (const ring of t.rings) ring.at += by;
  t.finaleAt += by;
  t.endAt += by;
  e.state.nextEventAt += by;
  for (const p of Object.values(e.state.players)) if (p.presence) p.presence.until += by;
}

export function clearClosedPresence(e: Engine): void {
  for (const p of Object.values(e.state.players)) {
    const station = p.presence && e.findStation(p.presence.stationId);
    if (p.presence && (!station || !e.stationOpen(station))) p.presence = null;
  }
}

export function startFinaleNow(e: Engine): void {
  const t = e.state.timeline!;
  const length = t.endAt - t.finaleAt;
  t.finaleAt = e.clock;
  t.endAt = e.clock + length;
  t.rings = t.rings.filter((r) => r.closed);
  beginFinale(e);
}

export function endMatch(e: Engine): void {
  const s = e.state;
  s.status = 'ended';
  s.emergency = false;
  s.pauseMessage = '';
  s.events = [];
  s.drops = [];
  s.quiet = [];
  endAll(e);
  // Positions are for playing with, so nothing of them outlives the match.
  for (const p of Object.values(s.players)) { p.place = null; p.spot = null; p.zoneHitAt = null; p.presence = null; delete p.scannedAt; }
  s.origin = null;
  s.learned = {};
  const top = e.board().filter((r) => r.rank === 1);
  e.emit({ all: true }, 'ended', top.length ? `Operation complete. ${top.map((r) => r.name).join(' and ')} ${top.length > 1 ? 'share the win' : 'win'}` : 'Operation complete', 'good');
}

/* ---------- Surprise events and supply drops ---------- */

export const randomItem = (e: Engine): ItemKind => pick(e.random, e.state.config.shooter ? ITEMS : ITEMS.filter((i) => i !== 'ammo'));

export function runWorldEvents(e: Engine): void {
  const s = e.state;
  s.events = s.events.filter((ev) => ev.until > e.clock);
  s.drops = s.drops.filter((d) => d.until > e.clock && d.left > 0);
  for (const squad of Object.values(s.squads)) if (squad.pulse && squad.pulse.until <= e.clock) squad.pulse = null;
  if (s.status !== 'live' || e.clock < s.nextEventAt) return;
  s.nextEventAt = e.clock + s.config.eventEverySec * 1000;
  // An event that the finale would cut short is only confusing.
  if (e.clock + s.config.eventLengthSec * 1000 > s.timeline!.finaleAt) return;
  const kinds: WorldEventKind[] = ['supply_drop', 'supply_drop', 'double_points', 'broadcast', 'field_hospital', 'blackout'];
  // Every other one is a surprise event with rules of its own, where the match has those.
  if (s.config.surpriseEvents && e.random() < 0.5) surprise(e);
  else triggerEvent(e, pick(e.random, kinds));
}

export function triggerEvent(e: Engine, kind: WorldEventKind, checkpointId?: string): string {
  const s = e.state;
  const info = WORLD_EVENT_INFO[kind];
  const until = Math.min(e.clock + s.config.eventLengthSec * 1000, s.timeline!.finaleAt);
  if (kind === 'supply_drop') {
    const closing = (id: string) => (e.zoneClosesAt(e.zoneOf(e.station(id))) ?? Number.POSITIVE_INFINITY) < until;
    const choices = e.openStations().filter((c) => (checkpointId ? c.id === checkpointId : !closing(c.id)));
    must(choices.length, 'closed', 'No open station can take a supply drop');
    const station = pick(e.random, choices);
    must(!s.drops.some((d) => d.stationId === station.id), 'already', `${station.label} already has a supply drop`);
    s.drops.push({ id: newId(), stationId: station.id, until, left: s.config.supplyClaims, claimedBy: [] });
    e.emit({ all: true }, 'supply_drop', `Supply drop at ${publicName(e, station)}. First ${s.config.supplyClaims} squads to check in collect it`, 'good');
    return `Supply drop sent to ${station.label}`;
  }
  must(!s.events.some((ev) => ev.kind === kind), 'already', `${info.name} is already running`);
  s.events.push({ id: newId(), kind, until, ...(kind === 'broadcast' ? { puzzle: soloPuzzle(e.random, true) } : {}) });
  e.emit({ all: true }, kind, `${info.name}. ${info.blurb}`, kind === 'blackout' ? 'bad' : 'good');
  return `${info.name} started`;
}

export function claimDrop(e: Engine, p: Player, squad: Squad, dropId: string): unknown {
  const drop = e.state.drops.find((d) => d.id === dropId && d.until > e.clock);
  must(drop, 'gone', 'That supply drop has gone');
  must(!drop.claimedBy.includes(squad.id), 'already', 'Your squad has already collected this drop');
  must(drop.left > 0, 'gone', 'That supply drop is empty');
  must(e.presence(p)?.station.id === drop.stationId, 'not_here', `Check in at ${nameFor(e, squad, e.station(drop.stationId))} first`);
  drop.claimedBy.push(squad.id);
  drop.left -= 1;
  const found = [randomItem(e), randomItem(e)].filter((item) => e.giveItem(squad, item));
  e.score(squad, e.state.config.points.supply);
  const note = `Supply drop: +${e.state.config.points.supply}${found.length ? `, ${found.map((i) => ITEM_INFO[i].name).join(' and ')}` : ''}`;
  e.emit({ squadId: squad.id }, 'drop.claimed', note, 'good');
  return { note };
}

export function solveBroadcast(e: Engine, p: Player, squad: Squad, answer: string): unknown {
  e.requireActive(p);
  const event = e.state.events.find((ev) => ev.kind === 'broadcast' && ev.until > e.clock);
  must(event?.puzzle, 'gone', 'The broadcast has ended');
  const entry = (squad.broadcasts[event.id] ??= { solved: false, lockedUntil: 0 });
  must(!entry.solved, 'already', 'Your squad has already solved this broadcast');
  must(entry.lockedUntil <= e.clock, 'locked', 'Wait a moment before trying again');
  if (!matches([event.puzzle.answer], answer)) {
    entry.lockedUntil = e.clock + 8_000;
    return { note: 'Not right. Try again in 8 seconds', correct: false };
  }
  entry.solved = true;
  e.score(squad, e.state.config.points.broadcast);
  e.emit({ squadId: squad.id }, 'broadcast.solved', `${p.name} solved the broadcast. +${e.state.config.points.broadcast}`, 'good');
  return { note: 'Broadcast solved', correct: true };
}

/* ---------- Finale: the Shadow Core ---------- */

function beginFinale(e: Engine): void {
  const s = e.state;
  s.status = 'finale';
  s.events = [];
  s.drops = [];
  endAll(e);
  for (const squad of Object.values(s.squads)) {
    for (const [id, m] of Object.entries(squad.missions)) {
      if (m.status === 'active') cancel(e, squad, id, 'the finale has begun');
      else if (m.status !== 'done') delete squad.missions[id];
    }
    if (!s.config.hunt) openChallenge(e, squad);
  }
  clearClosedPresence(e);
  const text = s.config.hunt ? 'The zone has closed around the Shadow Core. Squads with a pass: walk there and have it scanned' : 'The Shadow Core is exposed. Every other zone is closed';
  e.emit({ all: true }, 'finale', text, 'bad');
}

export const newCore = (random: Random): SquadCore => ({
  stage: 'breach', puzzle: makePuzzle({ type: 'guards', difficulty: 2 }, random)!, attempts: 0, lockedUntil: 0, synced: {}, place: null, award: null,
});
export function openChallenge(e: Engine, squad: Squad): void {
  squad.core = newCore(e.random);
  if (!squad.coreId) assignCore(e, squad);
}

/** Sends every squad to a spawn, and moves the start of play back when they go in groups. */
export function deploy(e: Engine): void {
  const waves = assignSpawns(e);
  const t = e.state.timeline!;
  t.waveMs = t.liveAt;
  if (waves > 1) shiftTimeline(e, (waves - 1) * t.waveMs);
}

export const coreNeeded = (e: Engine, squad: Squad): number => e.minPresent(squad.id, e.state.config.finaleMinPresent);

function atCore(e: Engine, p: Player, squad: Squad) {
  e.requireActive(p);
  must(e.state.status === 'finale' && squad.core, 'not_finale', e.state.status === 'finale' ? 'Your squad is not in the final challenge' : 'The Shadow Core is still hidden');
  const here = e.requirePresence(p);
  must(here.zone.core, 'not_here', 'Check in at the Shadow Core');
  must(squad.core.stage !== 'captured', 'done', 'Your squad has captured the Core');
  return squad.core;
}

/** Counts squad members at any core station, so a crowd can spread across several. */
export const presentAtCore = (e: Engine, squad: Squad): number =>
  e.members(squad.id).filter((m) => m.hp > 0 && e.presence(m)?.zone.core).length;

export function submitCore(e: Engine, p: Player, squad: Squad, answer: string): unknown {
  const core = atCore(e, p, squad);
  must(core.stage === 'breach' || core.stage === 'decode', 'wrong_stage', 'Synchronise your squad first');
  const needed = coreNeeded(e, squad);
  must(presentAtCore(e, squad) >= needed, 'need_squad', `${needed} squad members must be standing at the Core`);
  must(core.lockedUntil <= e.clock, 'locked', 'Wait a moment before trying again');
  must(maySubmit(e, p, squad, core.puzzle.submitRole), 'wrong_role', `${ROLE_INFO[core.puzzle.submitRole ?? 'decoder'].name} enters this answer`);
  if (!solves(core.puzzle, answer)) {
    return wrong(e, p, core);
  }
  if (core.stage === 'breach') {
    core.stage = 'sync';
    core.synced = {};
    e.emit({ squadId: squad.id }, 'core.breach', 'Core breached. Now synchronise: everyone press together', 'good');
    return { note: 'Core breached', correct: true };
  }
  const { coreFirst, coreStep, coreMinimum } = e.state.config.points;
  e.state.captures += 1;
  core.stage = 'captured';
  core.place = e.state.captures;
  core.award = Math.max(Math.min(coreFirst, coreMinimum), coreFirst - coreStep * (core.place - 1));
  e.score(squad, core.award);
  e.emit({ all: true }, 'core.captured', `${squad.name} captured the Shadow Core`, 'warn', { place: core.place, award: core.award });
  if (Object.values(e.state.squads).every((q) => (q.core ? q.core.stage === 'captured' : e.state.config.hunt))) endMatch(e);
  return { note: `Core captured. +${core.award}`, correct: true };
}

export function syncCore(e: Engine, p: Player, squad: Squad): unknown {
  const core = atCore(e, p, squad);
  must(core.stage === 'sync', 'wrong_stage', 'There is nothing to synchronise');
  const since = e.clock - e.state.config.syncWindowSec * 1000;
  core.synced = Object.fromEntries(Object.entries(core.synced).filter(([id, at]) => at > since && e.state.players[id]));
  core.synced[p.id] = e.clock;
  const needed = coreNeeded(e, squad);
  const count = Object.keys(core.synced).length;
  if (count < needed) return { note: `${count} of ${needed} linked. The others have ${e.state.config.syncWindowSec} seconds` };
  core.stage = 'decode';
  core.attempts = 0;
  core.lockedUntil = 0;
  core.hint = '';
  core.hints = 0;
  core.puzzle = makePuzzle({ type: 'rotor', difficulty: 2 }, e.random, 'gunner')!;
  e.emit({ squadId: squad.id }, 'core.sync', 'Squad synchronised. Run the cipher machine, and The Boss enters the final word', 'good');
  return { note: 'Synchronised' };
}
