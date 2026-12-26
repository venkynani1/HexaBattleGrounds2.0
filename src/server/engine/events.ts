import { EVENT_MISSION, HOLDERS, SPECIAL_INFO, SQUAD_SIZE } from '../../shared/constants.ts';
import type { SpecialKind } from '../../shared/constants.ts';
import type { Checkpoint } from '../../shared/campus.ts';
import type { PlanEvent } from '../../shared/protocol.ts';
import { isFull } from './crowd.ts';
import type { Engine } from './engine.ts';
import { makeDef } from './extras.ts';
import { whereIs } from './hunt.ts';
import { newId, pick, seededRandom } from './ids.ts';
import { endsAt, open } from './missions.ts';
import { matches } from './puzzles.ts';
import { must } from './state.ts';
import type { Player, Special, SpecialEntry, SpecialPhoto, Squad } from './state.ts';

/*
 * Surprise events with rules of their own. Each reward is given once per squad and event, everything runs on the match
 * clock, so a pause holds all of it, and an event that a closure or a crowd makes unfair ends without a winner.
 */

/** Two at a time is as much as anyone can follow. */
const MAX_AT_ONCE = 2;
/** A zone is only held by people who have scanned there lately. */
const HOLD_FRESH_MS = 180_000;
/** Leave the zone alone for longer than this and the time held starts again. */
const ABANDONED_MS = 60_000;

const PROPS = ['a fictional number plate card', 'an Office Shadows sign', 'a sealed evidence envelope', 'a paper hat from the props box'] as const;

export const specials = (e: Engine): Special[] => (e.state.specials ??= []);
const find = (e: Engine, id: string): Special => {
  const ev = specials(e).find((x) => x.id === id);
  must(ev, 'gone', 'That event does not exist any more');
  return ev;
};
export const eligible = (ev: Special, squad: Squad): boolean => !ev.squadIds || ev.squadIds.includes(squad.id);
const entry = (ev: Special, squadId: string): SpecialEntry => (ev.entries[squadId] ??= {});
const name = (ev: Special) => SPECIAL_INFO[ev.kind].name;

/* ---------- Planning ---------- */

const usesStation = (kind: SpecialKind) => kind === 'golden' || kind === 'landmark' || kind === 'control';

export function plan(e: Engine, input: PlanEvent): string {
  const s = e.state;
  const info = SPECIAL_INFO[input.kind];
  const startsAt = e.clock + input.startsInSec * 1000;
  const until = Math.min(startsAt + (input.lengthSec ?? Math.max(60, s.config.eventLengthSec)) * 1000, s.timeline!.finaleAt);
  must(until - startsAt >= 60_000, 'too_late', 'An event needs at least a minute before the finale');
  const busy = specials(e).filter((x) => (x.status === 'planned' || x.status === 'running') && x.startsAt < until && x.until > startsAt);
  must(!busy.some((x) => x.kind === input.kind), 'overlap', `${info.name} is already planned for that time`);
  must(busy.length < MAX_AT_ONCE, 'overlap', `Only ${MAX_AT_ONCE} surprise events can run at the same time`);

  let station: Checkpoint | null = null;
  if (usesStation(input.kind)) {
    const taken = new Set([...busy.map((x) => x.stationId), ...s.drops.map((d) => d.stationId)]);
    const good = e.openStations().filter((c) => endsAt(e, c) >= until && !taken.has(c.id) && !e.zoneOf(c).core && !isFull(e, c) && (input.kind !== 'landmark' || c.clue || input.text));
    if (input.stationId) {
      station = e.station(input.stationId);
      must(good.some((c) => c.id === station!.id), 'closed', `${station.label} cannot host this event. It is closed, closes too soon, is full, is in use, belongs to the final${input.kind === 'landmark' ? ' or has no clue' : ''}`);
    } else {
      must(good.length, 'closed', 'No open station can host this event');
      station = pick(e.random, good);
    }
  }
  for (const id of input.squadIds ?? []) e.squad(id);
  const place = station && e.zoneRef(station.zoneId);
  const text = {
    photo: () => input.text || `Take a photo of ${pick(e.random, PROPS)} from the event’s own props. No real number plates, badges, screens or people outside your squad.`,
    golden: () => 'One open QR code has turned to gold. The first squad to scan it wins.',
    sync: () => 'Check in at the same station, all of you, and then press the button together.',
    landmark: () => input.text || station!.clue!,
    transmission: () => 'A coded message for every squad. It is part of the game, not a safety alert. Decode it together from where you are.',
    control: () => `Hold ${station!.label && e.qrName(station!)} by staying checked in there, at least ${HOLDERS} of you, for ${s.config.holdSec} seconds in all. Rivals holding it too stop the clock for everyone.`,
  }[input.kind]();
  const hint = input.hint || {
    photo: () => 'Look at the props table near the Game Master.', golden: () => `The golden code is in ${place!.zone.name}.`, landmark: () => `It is in ${whereIs(e, station!)}.`,
    sync: () => '', transmission: () => '', control: () => '',
  }[input.kind]();
  const ev: Special = {
    id: newId(), kind: input.kind, status: 'planned', startsAt, until, points: input.points ?? s.config.points.events[input.kind], stationId: station?.id ?? null,
    squadIds: input.squadIds?.length ? input.squadIds : null, text, hint, winners: input.winners ?? 1, answer: input.answer || null, entries: {}, photos: [], award: null,
  };
  specials(e).push(ev);
  if (input.startsInSec === 0) begin(e, ev);
  else e.emit({ host: true }, 'event.planned', `${info.name} is planned for minute ${Math.round((startsAt - s.timeline!.liveAt) / 60_000)}`);
  return `${info.name} ${input.startsInSec === 0 ? 'started' : 'planned'}${station ? ` at ${station.label}` : ''}`;
}

function tell(e: Engine, ev: Special, type: string, text: string, tone: 'good' | 'warn' | 'info'): void {
  if (!ev.squadIds) e.emit({ all: true }, type, text, tone, { eventId: ev.id });
  else for (const id of ev.squadIds) if (e.state.squads[id]) e.emit({ squadId: id }, type, text, tone, { eventId: ev.id });
}

function begin(e: Engine, ev: Special): void {
  const station = ev.stationId ? e.findStation(ev.stationId) : null;
  if (ev.stationId && (!station || !e.stationOpen(station) || endsAt(e, station) < ev.until)) return stop(e, ev, 'cancelled', 'its station has closed');
  ev.status = 'running';
  ev.tickedAt = e.clock;
  tell(e, ev, 'event.start', `${name(ev)}: ${ev.points} points. ${ev.text}`, 'good');
}

function stop(e: Engine, ev: Special, how: 'ended' | 'cancelled', why: string): void {
  ev.status = how;
  for (const squad of Object.values(e.state.squads)) delete squad.missions[EVENT_MISSION + ev.id];
  tell(e, ev, how === 'ended' ? 'event.end' : 'event.cancelled', `${name(ev)} ${how === 'ended' ? 'is over' : 'was cancelled'}: ${why}`, how === 'ended' ? 'info' : 'warn');
}

export function cancelEvent(e: Engine, id: string): string {
  const ev = find(e, id);
  must(ev.status === 'planned' || ev.status === 'running', 'over', 'That event is already over');
  if (ev.status === 'planned') ev.status = 'cancelled';
  else stop(e, ev, 'cancelled', 'the Game Master called it off');
  return `${name(ev)} cancelled`;
}

/** Everything that depends on time. */
export function run(e: Engine): void {
  for (const ev of specials(e)) {
    if (ev.status === 'planned' && ev.startsAt <= e.clock) begin(e, ev);
    if (ev.status !== 'running') continue;
    if (ev.stationId && !e.stationOpen(e.station(ev.stationId))) { stop(e, ev, 'cancelled', 'its station has closed. Nobody loses anything'); continue; }
    if (ev.kind === 'control') hold(e, ev);
    if (ev.status === 'running' && ev.until <= e.clock) stop(e, ev, 'ended', ev.photos.some((p) => p.status === 'pending') ? 'the Game Master is still looking at the entries' : 'time is up');
  }
}

/** The finale ends every event. Photos that were in time can still be judged. */
export function endAll(e: Engine): void {
  for (const ev of specials(e)) if (ev.status === 'running' || ev.status === 'planned') { ev.status = 'ended'; for (const squad of Object.values(e.state.squads)) delete squad.missions[EVENT_MISSION + ev.id]; }
}

/* ---------- Rewards ---------- */

function win(e: Engine, ev: Special, squad: Squad): string {
  const mine = entry(ev, squad.id);
  must(!mine.won, 'already', 'Your squad has already won this');
  mine.won = { at: e.clock, points: ev.points };
  e.score(squad, ev.points);
  e.emit({ all: true }, 'event.won', `${squad.name}: ${name(ev)}, +${ev.points}`, 'good', { eventId: ev.id, squadId: squad.id, points: ev.points });
  return `${name(ev)}: +${ev.points}`;
}

const running = (e: Engine, id: string, squad: Squad, kind: SpecialKind): Special => {
  const ev = find(e, id);
  must(ev.kind === kind, 'wrong_event', 'That does not belong to this event');
  must(ev.status === 'running' && ev.until > e.clock, 'over', 'This event is over');
  must(eligible(ev, squad), 'not_for_you', 'This event is for other squads');
  return ev;
};

/** What a scan means for the events. Returns lines for the player's note. */
export function onScan(e: Engine, squad: Squad, stationId: string): string[] {
  const notes: string[] = [];
  for (const ev of specials(e)) {
    if (ev.status !== 'running' || ev.stationId !== stationId || !eligible(ev, squad) || ev.entries[squad.id]?.won) continue;
    if (ev.kind === 'landmark') notes.push(win(e, ev, squad));
    if (ev.kind === 'golden') {
      notes.push(win(e, ev, squad));
      if (Object.values(ev.entries).filter((x) => x.won).length >= ev.winners) stop(e, ev, 'ended', 'the golden code has been found');
    }
  }
  return notes;
}

export function confirmSync(e: Engine, p: Player, squad: Squad, id: string): unknown {
  e.requireActive(p);
  const ev = running(e, id, squad, 'sync');
  const here = e.requirePresence(p);
  const mine = entry(ev, squad.id);
  must(!mine.won, 'already', 'Your squad has already done this');
  const since = e.clock - e.state.config.syncWindowSec * 1000;
  mine.confirmed = Object.fromEntries(Object.entries(mine.confirmed ?? {}).filter(([q, at]) => at > since && e.state.players[q] && e.presence(e.state.players[q])?.station.id === here.station.id));
  mine.confirmed[p.id] = e.clock;
  const needed = e.minPresent(squad.id, SQUAD_SIZE);
  const count = Object.keys(mine.confirmed).length;
  if (count < needed) return { note: `${count} of ${needed}. The others have ${e.state.config.syncWindowSec} seconds, at this same station` };
  return { note: win(e, ev, squad) };
}

export function startTransmission(e: Engine, p: Player, squad: Squad, id: string): unknown {
  e.requireActive(p);
  const ev = running(e, id, squad, 'transmission');
  must(!ev.entries[squad.id]?.won, 'already', 'Your squad has already decoded this');
  must(!squad.missions[EVENT_MISSION + id], 'already', 'Your squad is already working on it');
  const left = Math.floor((ev.until - e.clock) / 1000);
  must(left >= 45, 'closing', 'There is too little time left for this one');
  open(e, squad, makeDef(e, squad, EVENT_MISSION + id, { title: name(ev), brief: ev.text, points: ev.points, timeLimitSec: left, difficulty: 1 }), true);
  e.emit({ squadId: squad.id }, 'mission.start', `${p.name} opened the coded transmission`);
  return { note: 'Transmission open' };
}
export const solvedEvent = (e: Engine, squad: Squad, id: string): string => win(e, find(e, id), squad);

export function buyEventHint(e: Engine, p: Player, squad: Squad, id: string): unknown {
  e.requireRoleOrStandIn(p, 'gunner');
  e.requireActive(p);
  const ev = find(e, id);
  must(ev.status === 'running' && eligible(ev, squad), 'over', 'This event is over');
  must(ev.hint, 'no_hint', 'There is no hint for this event');
  const mine = entry(ev, squad.id);
  must(!mine.hint, 'already', 'Your squad already has this hint');
  const cost = e.state.config.points.hint;
  must(squad.score >= cost, 'low_score', `A hint costs ${cost} points. Your squad has ${squad.score}`);
  mine.hint = true;
  e.score(squad, -cost);
  e.emit({ squadId: squad.id }, 'hint', `${p.name} bought a hint for ${cost} points. ${ev.hint}`, 'warn', { eventId: id, cost });
  return { note: ev.hint };
}

/* ---------- Holding a zone ---------- */

const holds = (e: Engine, ev: Special, squad: Squad): boolean =>
  eligible(ev, squad) && e.members(squad.id).filter((m) => m.hp > 0 && e.presence(m)?.station.id === ev.stationId && e.clock - (m.scannedAt ?? 0) <= HOLD_FRESH_MS).length >= e.minPresent(squad.id, HOLDERS);

function hold(e: Engine, ev: Special): void {
  const past = Math.max(0, Math.min(e.clock, ev.until) - (ev.tickedAt ?? e.clock));
  ev.tickedAt = e.clock;
  const station = e.station(ev.stationId!);
  if (isFull(e, station)) return stop(e, ev, 'cancelled', 'too many people are there. Please spread out. Nobody loses anything');
  const holders = Object.values(e.state.squads).filter((q) => holds(e, ev, q));
  ev.contested = holders.length > 1;
  for (const [id, x] of Object.entries(ev.entries)) {
    if (holders.some((q) => q.id === id)) x.away = 0;
    else if (x.held) { x.away = (x.away ?? 0) + past; if (x.away > ABANDONED_MS) { x.held = 0; x.away = 0; } }
  }
  // With two squads there, nobody's time runs, so two can never finish together.
  if (holders.length !== 1) return undefined;
  const [squad] = holders;
  const mine = entry(ev, squad!.id);
  mine.held = (mine.held ?? 0) + past;
  if (mine.held < e.state.config.holdSec * 1000) return undefined;
  win(e, ev, squad!);
  return stop(e, ev, 'ended', `${squad!.name} held it`);
}

/* ---------- Photos and what can replace them ---------- */

function receive(e: Engine, ev: Special, p: Player, squad: Squad, entryOf: Pick<SpecialPhoto, 'id' | 'kind'> & { text?: string; approved?: boolean }): SpecialPhoto {
  e.state.receipts = (e.state.receipts ?? 0) + 1;
  const photo: SpecialPhoto = { id: entryOf.id, kind: entryOf.kind, text: entryOf.text ?? '', squadId: squad.id, by: p.name, seq: e.state.receipts, at: e.clock, status: entryOf.approved ? 'approved' : 'pending', reason: '' };
  ev.photos.push(photo);
  e.emit({ squadId: squad.id }, 'event.entry', `${p.name} sent your entry for ${name(ev)}. Receipt ${photo.seq}`, 'info', { eventId: ev.id, seq: photo.seq });
  return photo;
}

export function checkEntry(e: Engine, p: Player, id: string): Special {
  const squad = e.squad(p.squadId);
  e.requireActive(p);
  const ev = running(e, id, squad, 'photo');
  must(!ev.photos.some((x) => x.squadId === squad.id && x.status !== 'rejected'), 'already', 'Your squad already has an entry waiting. You can send another one if it is turned down');
  return ev;
}

/** The order in which entries arrive here is the order that counts. */
export function addPhoto(e: Engine, playerId: string, eventId: string, photoId: string): number {
  const p = e.player(playerId);
  const sent = specials(e).find((x) => x.id === eventId)?.photos.find((x) => x.id === photoId && x.squadId === p.squadId);
  // The answer to an upload can get lost. Sending the same picture again is not a second entry.
  if (sent) return sent.seq;
  const ev = checkEntry(e, p, eventId);
  return receive(e, ev, p, e.squad(p.squadId), { id: photoId, kind: 'photo' }).seq;
}

export function answerInstead(e: Engine, p: Player, squad: Squad, id: string, answer: string): unknown {
  const ev = checkEntry(e, p, id);
  const mine = entry(ev, squad.id);
  must((mine.lockedUntil ?? 0) <= e.clock, 'locked', 'Wait a moment before trying again');
  if (ev.answer && !matches([ev.answer], answer)) {
    mine.lockedUntil = e.clock + 10_000;
    return { note: 'That is not what is on the prop card. Try again in 10 seconds', correct: false };
  }
  const { seq } = receive(e, ev, p, squad, { id: newId(), kind: 'text', text: ev.answer ? '' : answer, approved: Boolean(ev.answer) });
  settle(e, ev);
  return { note: `Entry received. Receipt ${seq}`, correct: true };
}

/** The first entry that was not turned down wins, and nobody wins while an earlier one still waits. */
function settle(e: Engine, ev: Special): void {
  const first = ev.photos.filter((x) => x.status !== 'rejected').sort((a, b) => a.seq - b.seq)[0];
  const winner = first?.status === 'approved' ? first : null;
  if (ev.award && ev.award.photoId !== winner?.id) {
    const loser = e.state.squads[ev.award.squadId];
    if (loser) {
      e.score(loser, -ev.award.points);
      delete entry(ev, loser.id).won;
      e.emit({ squadId: loser.id }, 'event.reversed', `The Game Master took back ${ev.award.points} points for ${name(ev)}`, 'bad', { eventId: ev.id });
    }
    ev.award = null;
    if (!winner && ev.status === 'ended' && ev.until > e.clock && e.state.status === 'live') ev.status = 'running';
  }
  if (!winner || ev.award) return;
  const squad = e.state.squads[winner.squadId];
  if (!squad) return;
  ev.award = { squadId: squad.id, photoId: winner.id, points: ev.points };
  win(e, ev, squad);
  if (ev.status === 'running') ev.status = 'ended';
}

export function review(e: Engine, photoId: string, approve: boolean, reason: string): string {
  must(e.state.status !== 'ended', 'ended', 'The match is over, so its scores are final');
  const ev = specials(e).find((x) => x.photos.some((p) => p.id === photoId));
  const photo = ev?.photos.find((p) => p.id === photoId);
  must(ev && photo, 'gone', 'That entry no longer exists');
  const status = approve ? 'approved' : 'rejected';
  must(photo.status !== status, 'already', `That entry is already ${status}`);
  must(approve || reason.length >= 3, 'no_reason', 'Say why, so that the squad can do better');
  photo.status = status;
  photo.reason = reason;
  const squad = e.state.squads[photo.squadId];
  settle(e, ev);
  const waiting = approve && ev.award?.photoId !== photo.id ? ' An earlier entry decides first' : '';
  if (squad) e.emit({ squadId: squad.id }, 'event.review', approve ? `Your entry for ${name(ev)} is accepted.${waiting}` : `Your entry for ${name(ev)} was turned down: ${reason}${ev.status === 'running' ? '. You can send another one' : ''}`, approve ? 'good' : 'warn', { eventId: ev.id, seq: photo.seq });
  return `Entry ${photo.seq} ${status}.${waiting}`;
}

/** For matches that start events by themselves. */
export function surprise(e: Engine): void {
  const kinds: SpecialKind[] = ['golden', 'sync', 'landmark', 'transmission', 'control'];
  const order = seededRandom(`${e.seed}/surprise/${specials(e).length}/${Math.round(e.clock / 1000)}`);
  // One that cannot run right now, such as a landmark that nobody described, makes room for the next.
  while (kinds.length) {
    const kind = pick(order, kinds);
    try { plan(e, { kind, startsInSec: 0 }); return; } catch { kinds.splice(kinds.indexOf(kind), 1); }
  }
}
