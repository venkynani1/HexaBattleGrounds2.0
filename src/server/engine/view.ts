import { ROLES } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { MissionDef } from '../../shared/campus.ts';
import { EVENT_MISSION, SPECIAL_INFO, SQUAD_SIZE, WORLD_EVENT_INFO } from '../../shared/constants.ts';
import type { CampusView, HostSpecialView, HostView, SpecialView, TallyView, MissionView, PuzzleView, PlayerView, StationView, ZoneStateView } from '../../shared/protocol.ts';
import { canHelp, quietUntil } from './combat.ts';
import { capacityOf, capacityPlan, isFull, occupancy } from './crowd.ts';
import type { Occupancy } from './crowd.ts';
import type { Engine } from './engine.ts';
import { eligible, specials } from './events.ts';
import { CATCH_UP, catchUpLeft, SIDE, sideOpen } from './extras.ts';
import { outlook } from './outlook.ts';
import { issuesOf, notReady } from './readiness.ts';
import { challengeDue, circleView, exactPlace, isOutside, knows, publicName, solvedQrs, whereIs } from './hunt.ts';
import { blockText, defOf, endsAt, limitOf, maySubmit, seriesAt, startBlock } from './missions.ts';
import { closingNumbers, radarCircle, spotOf } from './radar.ts';
import { canPhoto } from './photo.ts';
import { hintsLeft } from './roles.ts';
import { coreNeeded, presentAtCore } from './operations.ts';
import type { Player, Puzzle, Special, Squad } from './state.ts';

/*
 * The only way state leaves the server. Views are built field by field, never by copying state, so a secret has to
 * be added on purpose to leak. tests/unit/views.test.ts checks that none do.
 */

export const campusView = (e: Engine): CampusView => ({
  name: e.content.campus.name,
  sample: e.content.campus.sample,
  // Players of the live location game get people and a circle, not a floor plan.
  buildings: e.state.config.hunt ? [] : e.content.campus.buildings,
  // In the live location game, finding them is the point. Each squad's own view names the ones it has found.
  stations: e.state.config.hunt ? [] : e.content.campus.checkpoints
    .filter((c) => c.enabled)
    .map((c) => ({ id: c.id, label: c.label, zoneId: c.zoneId, position: c.position, core: e.zoneOf(c).core, geo: c.geo !== null })),
});

function matchView(e: Engine): PlayerView['match'] {
  const s = e.state;
  const t = s.timeline;
  const next = t?.rings.find((r) => !r.closed);
  return {
    id: s.id, code: s.code, status: s.status, config: s.config, campusName: e.content.campus.name, sampleCampus: e.content.campus.sample,
    liveAt: t?.liveAt ?? 0, finaleAt: t?.finaleAt ?? 0, endAt: t?.endAt ?? 0,
    nextRing: next && s.status !== 'finale' && s.status !== 'ended' ? { number: next.number, at: next.at, warned: next.warned } : null,
    ringsClosed: t?.rings.filter((r) => r.closed).length ?? 0,
    challengeDue: challengeDue(e), challengeAt: s.challengeAt ?? null,
    waiting: s.config.hunt ? Object.values(s.squads).filter((q) => q.pass && !q.pass.scanned).length : 0,
  };
}

const clockView = (e: Engine): PlayerView['clock'] => ({
  now: e.clock, paused: e.paused, emergency: e.state.emergency, pauseMessage: e.state.pauseMessage,
});

const zoneStates = (e: Engine): Record<string, ZoneStateView> =>
  Object.fromEntries(e.zones().filter((z) => z.kind === 'play').map((z) => [z.id, { open: e.zoneOpen(z), closesAt: e.zoneClosesAt(z) }]));

/** The board, a player's own part of it, and the parts of roles nobody in the squad can currently play. */
function puzzleView(e: Engine, p: Player, squad: Squad, puzzle: Puzzle | null): PuzzleView {
  if (!puzzle) return { shared: '', board: null, parts: [] };
  const mine = ROLES.filter((r) => puzzle.parts[r] && (r === p.role || e.roleAbsent(squad.id, r)));
  return { shared: puzzle.shared, board: puzzle.board ?? null, parts: mine.map((role) => ({ role, text: puzzle.parts[role]!, intel: puzzle.intel?.[role] ?? [] })) };
}

function missionView(e: Engine, p: Player, squad: Squad, def: MissionDef, here: boolean): MissionView {
  const series = seriesAt(e, squad, def.checkpointId);
  const m = squad.missions[def.id];
  const active = m?.status === 'active';
  const puzzle = active ? m.puzzle : null;
  const relay = def.type === 'relay' && active;
  const station = e.findStation(def.checkpointId);
  const block = active || m?.status === 'done' ? null : startBlock(e, def);
  return {
    id: def.id, type: def.type, title: def.title, brief: def.brief, points: def.points, difficulty: def.difficulty,
    minPresent: e.minPresent(squad.id, def.minPresent), timeLimitSec: limitOf(e, def),
    blocked: block && blockText(e, squad, def, block), closesAt: station ? endsAt(e, station) : null,
    status: m?.status ?? 'available', deadline: m?.deadline ?? null, lockedUntil: m?.lockedUntil ?? 0, retryAt: active || series.readyAt <= e.clock ? null : series.readyAt, nth: series.defs.findIndex((d) => d.id === def.id) + 1, total: series.defs.length,
    ...puzzleView(e, p, squad, puzzle), here, hint: m?.hint ?? '', tries: puzzle ? (m?.tries ?? []) : [],
    hintsLeft: m && puzzle ? hintsLeft(m) : 0,
    submitRole: puzzle?.submitRole ?? null, canSubmit: Boolean(here && puzzle && maySubmit(e, p, squad, puzzle.submitRole)),
    route: relay ? def.route.map((id, i) => ({ label: routeName(e, squad, id), done: i < m.progress })) : [],
  };
}

function routeName(e: Engine, squad: Squad, stationId: string): string {
  const station = e.findStation(stationId);
  if (!station) return '?';
  return knows(e, squad, station) ? station.label : publicName(e, station);
}

export function playerView(e: Engine, playerId: string): PlayerView | null {
  const p = e.state.players[playerId];
  if (!p) return null;
  const s = e.state;
  const squad = s.squads[p.squadId]!;
  const members = e.members(squad.id);
  const here = e.presence(p);
  const crowd = occupancy(e);
  const quiet = here && s.config.shooter ? quietUntil(e, here.zone.id) : null;
  const defs = e.content.campus.missions.filter((m) => m.enabled);
  const acts = (role: Role) => p.role === role || e.roleAbsent(squad.id, role);
  const scoutSees = p.role === 'scout' && s.status !== 'lobby';

  const stations: StationView[] = e.content.campus.checkpoints.filter((c) => c.enabled && knows(e, squad, c)).map((c) => {
    const visited = squad.visited.includes(c.id);
    return {
      id: c.id, open: e.stationOpen(c), visited, spawn: squad.spawnId === c.id,
      missions: visited || scoutSees
        ? defs.filter((m) => m.checkpointId === c.id).map((m) => ({ title: m.title, type: m.type, points: m.points, done: squad.missions[m.id]?.status === 'done' }))
        : null,
      drop: s.drops.some((d) => d.stationId === c.id && d.left > 0), full: isFull(e, c, crowd),
      ...(s.config.hunt ? { spot: { number: e.qrNumber(c), label: c.label, where: whereIs(e, c), landmark: c.landmark ?? '', approach: c.approach ?? '' } } : {}),
    };
  });

  const series = here ? seriesAt(e, squad, here.station.id) : null;
  const own = Object.values(squad.missions).flatMap((m) => (m.own && m.status === 'active' ? [m.own] : []));
  const missions = [...own.map((m) => missionView(e, p, squad, m, m.checkpointId === '' || m.checkpointId === here?.station.id)), ...(s.status !== 'live' ? [] : defs
    .filter((m) => squad.missions[m.id]?.status === 'active' || m.id === series?.next?.id)
    .map((m) => missionView(e, p, squad, m, m.checkpointId === here?.station.id)))];

  const ring = s.status === 'live' ? s.timeline?.rings.find((r) => !r.closed) : undefined;
  const rivals = p.role === 'scout' && here
    ? Object.values(s.players).filter((q) => q.squadId !== squad.id && q.hp > 0 && e.presence(q)?.zone.id === here.zone.id).length
    : null;

  return {
    match: matchView(e),
    clock: clockView(e),
    me: {
      id: p.id, name: p.name, role: p.role, hp: p.hp, shield: p.shield, ready: p.ready, ammo: p.ammo, nextShotAt: p.nextShotAt,
      reloadUntil: p.reloadUntil, skillAt: p.skillAt, reviveAt: p.reviveAt, pulseAt: p.pulseAt, recoverAt: p.recoverAt,
      recovery: p.recovery && { prompt: p.recovery.prompt, retryAt: p.recovery.retryAt, used: p.recovery.used },
      protectedUntil: p.protectedUntil,
      presence: here && { stationId: here.station.id, zoneId: here.zone.id, label: here.station.label, until: here.until, combat: here.zone.combat && s.config.shooter && quiet === null, full: isFull(e, here.station, crowd), quietUntil: quiet },
      sharing: p.sharing ?? false, mustShare: e.mustShare(p), consent: p.consent ?? 0,
      issues: s.status === 'lobby' ? issuesOf(e, p) : [], camera: p.check?.camera ?? null, typed: p.typed ?? false, noTarget: p.noTarget ?? false,
      acked: s.pausedWall !== null && p.ackAt === s.pausedWall, zoneHitAt: p.zoneHitAt ?? null,
      nextStationAt: p.nextStationAt, badgeNumber: p.badgeTag ? (e.content.badgeTags[p.badgeTag] ?? null) : null,
      exposed: Boolean(s.config.shooter && here?.zone.combat && quiet === null && !p.noTarget && e.playing && p.hp > 0), stats: p.stats,
    },
    squad: {
      id: squad.id, number: squad.number ?? 0, name: squad.name, code: squad.code, score: squad.score, spawnId: squad.spawnId,
      members: members.map((m) => {
        const at = e.presence(m);
        return {
          id: m.id, name: m.name, role: m.role, hp: m.hp, shield: m.shield, ready: m.ready, online: m.online, recoverAt: m.recoverAt,
          station: at?.station.label ?? null, here: Boolean(at && here && at.zone.id === here.zone.id), deployed: m.deployed, spot: s.config.hunt ? spotOf(m) : null, qr: s.config.hunt && at ? e.qrNumber(at.station) : null,
          helpers: m.hp > 0 ? [] : Object.entries(m.helpers ?? {}).filter(([, t]) => t > e.clock - s.config.syncWindowSec * 1000).map(([id]) => id), canHelp: canHelp(e, p, m),
        };
      }),
      items: Object.entries(squad.items).filter(([, n]) => n > 0).map(([kind, count]) => ({ kind: kind as keyof Squad['items'], count })),
      absent: s.status === 'lobby' ? [] : ROLES.filter((r) => e.roleAbsent(squad.id, r)),
      order: squad.order ? { text: squad.order.text, by: squad.order.by, at: squad.order.at } : null,
      marked: squad.marked ?? null,
      photo: squad.photo ?? null,
      canPhoto: canPhoto(e, p),
      pass: s.config.hunt && s.status !== 'lobby' ? { solved: solvedQrs(e, squad), needed: s.config.passQrs, credits: squad.catchup?.credits ?? 0, code: squad.pass?.code ?? null, scanned: squad.pass?.scanned ?? false } : null,
      outlook: s.config.hunt && s.status === 'live' ? outlook(e, squad) : null,
      catchUp: catchUpView(e, squad),
      side: sideOpen(e, squad) ? { readyAt: squad.side?.readyAt ?? 0, running: Boolean(squad.missions[SIDE]) } : null,
      wave: waveView(e, squad),
      corePoint: squad.coreId ? (e.findStation(squad.coreId)?.label ?? null) : null,
      clues: (squad.clues ?? []).flatMap((id) => {
        const c = e.findStation(id);
        if (!c || squad.visited.includes(id) || !e.stationOpen(c)) return [];
        return [{ stationId: id, number: e.qrNumber(c), where: whereIs(e, c), text: c.clue ?? '', missions: defs.filter((m) => m.checkpointId === id).map((m) => ({ title: m.title, points: m.points })) }];
      }),
      unfound: s.config.hunt ? e.openStations().filter((c) => !knows(e, squad, c)).length : 0,
    },
    progress: s.status !== 'lobby' && acts('gunner') ? progressView(e, squad) : null,
    support: s.status !== 'lobby' && acts('medic') ? { prompt: squad.support?.puzzle?.prompt ?? null, retryAt: squad.support?.retryAt ?? 0, readyAt: squad.support?.readyAt ?? 0 } : null,
    stations,
    zones: s.config.hunt ? {} : zoneStates(e),
    circle: radarCircle(e),
    closing: s.config.hunt && ring?.warned ? closingNumbers(e, ring.number) : [],
    missions,
    series: s.status === 'live' && series?.defs.length ? { done: series.done, total: series.defs.length, readyAt: series.readyAt } : null,
    events: s.events.map((ev) => ({
      id: ev.id, kind: ev.kind, until: ev.until, text: WORLD_EVENT_INFO[ev.kind].blurb,
      ...(ev.puzzle ? { broadcast: { prompt: ev.puzzle.prompt, solved: squad.broadcasts[ev.id]?.solved ?? false, lockedUntil: squad.broadcasts[ev.id]?.lockedUntil ?? 0 } } : {}),
    })),
    drops: s.drops.filter((d) => d.left > 0).map((d) => ({
      id: d.id, stationId: s.config.hunt && !squad.visited.includes(d.stationId) && squad.spawnId !== d.stationId ? '' : d.stationId, label: routeName(e, squad, d.stationId), until: d.until, left: d.left, claimed: d.claimedBy.includes(squad.id),
    })),
    specials: specials(e).filter((ev) => ev.status === 'running' || (ev.status === 'planned' && ev.startsAt - e.clock < 300_000) || ev.photos.some((x) => x.squadId === squad.id)).map((ev) => specialView(e, p, squad, ev)),
    pulse: squad.pulse,
    signals: rivals,
    core: s.status === 'finale' && squad.core ? coreView(e, p, squad) : null,
  };
}

function catchUpView(e: Engine, squad: Squad): PlayerView['squad']['catchUp'] {
  const left = catchUpLeft(e, squad);
  const running = Boolean(squad.missions[CATCH_UP]);
  return left || running ? { left, readyAt: squad.catchup?.readyAt ?? 0, running } : null;
}

function waveView(e: Engine, squad: Squad): PlayerView['squad']['wave'] {
  const t = e.state.timeline;
  if (e.state.status !== 'deploy' || !t?.waveMs) return null;
  const of = Math.max(1, Math.round(t.liveAt / t.waveMs));
  const number = squad.wave ?? 0;
  return of < 2 ? null : { number: number + 1, of, from: number * t.waveMs, until: (number + 1) * t.waveMs };
}

function specialView(e: Engine, p: Player, squad: Squad, ev: Special): SpecialView {
  const mine = ev.entries[squad.id];
  const on = ev.status === 'running';
  const forUs = eligible(ev, squad);
  const photo = ev.photos.filter((x) => x.squadId === squad.id).at(-1);
  const since = e.clock - e.state.config.syncWindowSec * 1000;
  const station = ev.stationId ? e.findStation(ev.stationId) : undefined;
  return {
    id: ev.id, kind: ev.kind, name: SPECIAL_INFO[ev.kind].name, running: on, startsAt: ev.startsAt, until: ev.until, points: ev.points,
    text: ev.status === 'planned' ? '' : ev.text, hint: mine?.hint ? ev.hint : null, hintCost: on && forUs && ev.hint && !mine?.hint ? e.state.config.points.hint : null,
    won: Boolean(mine?.won), forUs, started: Boolean(squad.missions[EVENT_MISSION + ev.id]),
    sync: on && ev.kind === 'sync' ? { confirmed: Object.entries(mine?.confirmed ?? {}).filter(([, at]) => at > since).map(([id]) => id), needed: e.minPresent(squad.id, SQUAD_SIZE) } : null,
    hold: on && ev.kind === 'control' && station ? { station: knows(e, squad, station) ? station.label : e.qrName(station), heldMs: Math.floor((mine?.held ?? 0) / 1000) * 1000, needMs: e.state.config.holdSec * 1000, contested: ev.contested ?? false, holding: e.presence(p)?.station.id === station.id } : null,
    photo: ev.kind === 'photo' ? { status: photo?.status ?? 'none', seq: photo?.seq ?? null, reason: photo?.reason ?? '', canType: true, lockedUntil: mine?.lockedUntil ?? 0 } : null,
  };
}

function hostSpecial(e: Engine, ev: Special): HostSpecialView {
  const name = (id: string) => e.state.squads[id]?.name ?? 'A squad that left';
  return {
    id: ev.id, kind: ev.kind, name: SPECIAL_INFO[ev.kind].name, status: ev.status, startsAt: ev.startsAt, until: ev.until, points: ev.points,
    station: ev.stationId ? (e.findStation(ev.stationId)?.label ?? null) : null, text: ev.text, answer: ev.answer, squads: ev.squadIds?.map(name) ?? null,
    winners: Object.entries(ev.entries).flatMap(([id, x]) => (x.won ? [{ squad: name(id), points: x.won.points }] : [])), contested: ev.contested ?? false,
    holding: Object.entries(ev.entries).flatMap(([id, x]) => (x.held ? [{ squad: name(id), heldMs: Math.floor(x.held / 1000) * 1000 }] : [])),
    photos: ev.photos.map((x) => ({ id: x.id, kind: x.kind, text: x.text, squadId: x.squadId, squad: name(x.squadId), by: x.by, seq: x.seq, at: x.at, status: x.status, reason: x.reason, won: ev.award?.photoId === x.id })),
  };
}

const EXTRA_TITLES: Record<string, string> = { [CATCH_UP]: 'Catch-up challenges', [SIDE]: 'Side missions', event: 'Coded transmissions' };
const tallyViews = (e: Engine): TallyView[] => Object.entries(e.state.tally ?? {}).map(([id, t]) => ({
  id, title: EXTRA_TITLES[id] ?? e.mission(id)?.title ?? id, started: t.started, solved: t.solved, timeout: t.timeout, jammed: t.jammed, cancelled: t.cancelled, wrong: t.wrong, hints: t.hints, averageMs: t.solved ? Math.round(t.solveMs / t.solved) : null,
}));

function progressView(e: Engine, squad: Squad): PlayerView['progress'] {
  const count = (status: string) => Object.values(squad.missions).filter((m) => m.status === status).length;
  return { done: count('done'), active: count('active'), failed: count('failed'), visited: squad.visited.length, openStations: e.openStations().length };
}

function coreView(e: Engine, p: Player, squad: Squad): PlayerView['core'] {
  const core = squad.core!;
  const coding = core.stage === 'breach' || core.stage === 'decode';
  const links = Object.values(core.synced);
  return {
    stage: core.stage, here: Boolean(e.presence(p)?.zone.core),
    stationLabels: e.openStations().map((c) => c.label), present: presentAtCore(e, squad), needed: coreNeeded(e, squad),
    ...puzzleView(e, p, squad, coding ? core.puzzle : null),
    hint: core.hint ?? '', hintsLeft: coding ? hintsLeft(core) : 0, submitRole: coding ? core.puzzle.submitRole : null,
    canSubmit: coding && maySubmit(e, p, squad, core.puzzle.submitRole), lockedUntil: core.lockedUntil,
    synced: core.stage === 'sync' ? Object.keys(core.synced) : [],
    syncUntil: core.stage === 'sync' && links.length ? Math.min(...links) + e.state.config.syncWindowSec * 1000 : null,
    place: core.place, award: core.award,
  };
}

export function hostView(e: Engine): HostView {
  const s = e.state;
  const players = Object.values(s.players);
  const crowd: Occupancy = occupancy(e);
  return {
    match: matchView(e),
    clock: clockView(e),
    board: e.board(),
    squads: Object.values(s.squads).map((q) => ({
      id: q.id, number: q.number ?? 0, name: q.name, code: q.code, score: q.score, items: Object.values(q.items).reduce((a, b) => a + b, 0),
      spawn: q.spawnId ? (e.findStation(q.spawnId)?.label ?? null) : null,
      missionsDone: Object.values(q.missions).filter((m) => m.status === 'done').length, coreStage: q.core?.stage ?? '', photo: q.photo?.id ?? null,
      solved: solvedQrs(e, q), pass: q.pass ? (q.pass.scanned ? 'scanned' : 'earned') : 'none',
      passSource: q.pass?.source ?? null, passReason: q.pass?.reason ?? '', outlook: outlook(e, q), wave: (q.wave ?? 0) + 1, corePoint: q.coreId ? (e.findStation(q.coreId)?.label ?? null) : null,
      active: Object.entries(q.missions).flatMap(([id, m]) => {
        const def = m.status === 'active' ? defOf(e, q, id) : undefined;
        return def ? [{ title: def.title, station: e.findStation(def.checkpointId)?.label ?? 'Anywhere', startedAt: m.startedAt, deadline: m.deadline, attempts: m.attempts }] : [];
      }), coreSynced: q.core?.stage === 'sync' ? Object.keys(q.core.synced).length : 0,
    })),
    players: players.map((p) => {
      const at = e.presence(p);
      return {
        id: p.id, name: p.name, role: p.role, squadId: p.squadId, hp: p.hp, ammo: p.ammo, online: p.online, ready: p.ready,
        station: at?.station.label ?? null, stationId: at?.station.id ?? null, presenceUntil: at?.until ?? null, recoverAt: p.recoverAt,
        badgeNumber: p.badgeTag ? (e.content.badgeTags[p.badgeTag] ?? null) : null, stats: p.stats,
        sharing: p.sharing ?? false, excused: p.excused ?? false, outside: s.config.hunt && s.status === 'live' && isOutside(e, p), place: exactPlace(p),
        issues: s.status === 'lobby' ? issuesOf(e, p) : [], camera: p.check?.camera ?? null, typed: p.typed ?? false, noTarget: p.noTarget ?? false,
        seenAt: p.seenAt ?? null, scannedAt: p.scannedAt ?? null, acked: s.pausedWall !== null && p.ackAt === s.pausedWall,
      };
    }),
    stations: e.content.campus.checkpoints.map((c) => ({
      id: c.id, number: e.qrNumber(c), label: c.label, zoneId: c.zoneId, enabled: c.enabled && !s.shutStations.includes(c.id), open: e.stationOpen(c),
      players: crowd.stations.get(c.id) ?? 0, capacity: capacityOf(e, c), full: isFull(e, c, crowd), closesAt: s.timeline ? endsAt(e, c) : null,
      running: Object.values(s.squads).filter((q) => Object.entries(q.missions).some(([id, m]) => m.status === 'active' && (defOf(e, q, id)?.checkpointId === c.id || defOf(e, q, id)?.route.slice(m.progress).includes(c.id)))).map((q) => q.name),
    })),
    crowds: e.zones().filter((z) => z.capacity && z.kind === 'play').map((z) => ({ id: z.id, name: z.name, players: crowd.zones.get(z.id) ?? 0, capacity: z.capacity! })),
    zones: zoneStates(e),
    circle: circleView(e),
    hazards: s.hazards.map((h) => ({ id: h.id, at: h.at, player: h.player, station: h.station, message: h.message, cleared: h.cleared })),
    events: s.events.map((ev) => ({ id: ev.id, kind: ev.kind, until: ev.until })),
    drops: s.drops.map((d) => ({ id: d.id, label: e.findStation(d.stationId)?.label ?? '?', until: d.until, left: d.left })),
    centred: e.content.campus.checkpoints.some((c) => c.enabled && c.geo && e.zoneOf(c).core) || radarCircle(e) !== null,
    problems: s.status === 'lobby' ? e.startProblems() : [],
    unready: s.status === 'lobby' ? notReady(e).length : 0,
    plan: e.passPlan(), capacity: capacityPlan(e),
    specials: specials(e).map((ev) => hostSpecial(e, ev)),
    quiet: (s.quiet ?? []).filter((q) => q.until > e.clock).map((q) => ({ id: q.id, zone: q.zoneId && (e.findZone(q.zoneId)?.name ?? '?'), from: q.from, until: q.until })),
    tally: tallyViews(e), wall: Date.now(),
  };
}
