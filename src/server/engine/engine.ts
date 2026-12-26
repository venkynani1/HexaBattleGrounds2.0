import { BOARD_KINDS } from '../../shared/boards.ts';
import { allZones, campusProblems, inPlay, stationNumbers } from '../../shared/campus.ts';
import type { Campus, Checkpoint, Floor, MissionDef, Zone, ZoneRef } from '../../shared/campus.ts';
import { metresBetween, outdoorFits } from '../../shared/geo.ts';
import { GameConfigSchema } from '../../shared/config.ts';
import type { GameConfig } from '../../shared/config.ts';
import { passPlan } from '../../shared/plan.ts';
import type { PassPlan } from '../../shared/plan.ts';
import { ITEM_INFO, MAX_SQUADS, ROLES, ROLE_INFO, SHOOTER, SQUAD_SIZE } from '../../shared/constants.ts';
import type { ItemKind, Role } from '../../shared/constants.ts';
import type { BoardRow, HostCommand, JoinInput, MatchResults, PlayerCommand, PlayerStats, Tone } from '../../shared/protocol.ts';
import * as combat from './combat.ts';
import * as crowd from './crowd.ts';
import * as events from './events.ts';
import * as extras from './extras.ts';
import { newId, newSecret, readableCode, secureRandom, signLiveBadge, stripPrefix, STATION_PREFIX, TAG_PREFIX } from './ids.ts';
import type { Random } from './ids.ts';
import * as hunt from './hunt.ts';
import * as missions from './missions.ts';
import * as operations from './operations.ts';
import { watchOutlooks } from './outlook.ts';
import * as radar from './radar.ts';
import * as readiness from './readiness.ts';
import * as roles from './roles.ts';
import { must } from './state.ts';
import type { GameEvent, MatchContent, MatchState, Player, Squad } from './state.ts';

const MAX_ITEMS = 8;
/** After this long offline, a player's puzzle parts and duties pass to the rest of the squad. */
const ABSENT_AFTER_MS = 180_000;

const emptyStats = (): PlayerStats => ({ shots: 0, hits: 0, knockouts: 0, downs: 0, healed: 0, revives: 0, missions: 0, stations: 0 });

export const newSquad = (name: string, number: number): Squad => ({
  id: newId(), number, name, code: readableCode(6), score: 0, knockouts: 0, spawnId: null, visited: [], items: {}, missions: {}, core: null, pulse: null, broadcasts: {},
});

export const newPlayer = (squadId: string, name: string, role: Role, config: GameConfig): Player => ({
  id: newId(), squadId, name, role, ready: false, online: false, offlineSince: 0,
  hp: config.maxHp, shield: 0, ammo: config.ammo, nextShotAt: 0, reloadUntil: 0, skillAt: 0, reviveAt: 0, pulseAt: 0,
  recoverAt: null, recovery: null, protectedUntil: 0, presence: null, lastStationId: null, nextStationAt: 0, deployed: false,
  badgeTag: null, badScans: 0, scanLockedUntil: 0, stats: emptyStats(),
});

export function createMatch(config: GameConfig): MatchState {
  return {
    id: newId(), code: readableCode(6), status: 'lobby', config, secret: newSecret(), seed: newSecret(),
    startedWall: null, pausedTotal: 0, pausedWall: null, emergency: false, pauseMessage: '', timeline: null,
    squads: {}, players: {}, shutStations: [], events: [], nextEventAt: 0, drops: [], captures: 0, knockoutLog: {}, hazards: [],
  };
}

/**
 * The whole game, as plain state plus the only code allowed to change it. It has no network, database or timers:
 * callers pass in the time, so tests can play a 90-minute match in milliseconds.
 *
 * All game times are milliseconds on the match clock, which starts with deployment and stands still while paused.
 */
export class Engine {
  readonly state: MatchState;
  content: MatchContent;
  readonly random: Random;
  clock = 0;
  private outbox: GameEvent[] = [];
  private zoneIndex = new Map<string, ZoneRef>();
  private numbers = new Map<string, number>();
  /** Outdoor maps that a phone's own position can be drawn on. */
  fits: ReturnType<typeof outdoorFits> = [];
  private stationIndex = new Map<string, Checkpoint>();
  private codeIndex = new Map<string, string>();
  private missionIndex = new Map<string, MissionDef[]>();

  constructor(state: MatchState, content: MatchContent, random: Random = secureRandom) {
    this.state = upgrade(state);
    this.random = random;
    this.content = content;
    this.setContent(content);
  }

  setContent(content: MatchContent): void {
    this.content = content;
    this.zoneIndex = new Map(allZones(content.campus).map((z) => [z.zone.id, z]));
    this.numbers = stationNumbers(content.campus);
    this.fits = outdoorFits(content.campus);
    this.stationIndex = new Map(content.campus.checkpoints.map((c) => [c.id, c]));
    this.missionIndex = new Map();
    for (const m of content.campus.missions) this.missionIndex.set(m.checkpointId, [...(this.missionIndex.get(m.checkpointId) ?? []), m]);
    this.codeIndex = new Map(Object.entries(content.stationCodes).map(([id, code]) => [code, id]));
  }

  /* ---------- Time ---------- */

  clockAt(wall: number): number {
    const s = this.state;
    if (s.startedWall === null) return 0;
    return Math.max(0, (s.pausedWall ?? wall) - s.startedWall - s.pausedTotal);
  }

  get paused(): boolean { return this.state.pausedWall !== null; }
  get playing(): boolean { return this.state.status === 'live' || this.state.status === 'finale'; }

  /** Applies everything that is due by now. Safe to call as often as you like. */
  tick(wall: number): void {
    this.clock = this.clockAt(wall);
    hunt.forgetOldPositions(this, wall);
    if (this.paused || !this.state.timeline || this.state.status === 'ended') return;
    operations.advanceTimeline(this);
    if (!this.playing) return;
    combat.recoverPlayers(this);
    hunt.hurtOutside(this);
    missions.expireMissions(this);
    operations.runWorldEvents(this);
    events.run(this);
    crowd.watchCrowds(this);
    watchOutlooks(this);
  }

  /** Makes up for a gap in which nothing ran, so that nobody loses time to it. After a long one, the host decides. */
  makeUpFor(savedAt: number, wall: number, autoResumeMs: number): void {
    const s = this.state;
    if (s.timeline && s.status !== 'ended' && s.pausedWall === null) {
      const down = Math.max(0, wall - savedAt);
      if (down > autoResumeMs) s.pausedWall = savedAt;
      else s.pausedTotal += down;
      this.clock = this.clockAt(wall);
      if (down > autoResumeMs) this.emit({ host: true }, 'restart', 'The server was down for a while, so the match is paused. Resume when everyone is ready', 'warn');
      else this.emit({ all: true }, 'restart', 'Connection restored. No time was lost', 'info');
    } else this.clock = this.clockAt(wall);
  }

  drain(): GameEvent[] {
    const out = this.outbox;
    this.outbox = [];
    return out;
  }

  emit(to: GameEvent['to'], type: string, text: string, tone: Tone = 'info', data?: Record<string, unknown>): void {
    this.outbox.push({ to, type, text, tone, at: this.clock, data });
  }

  /* ---------- Lookups ---------- */

  player(id: string): Player {
    const p = this.state.players[id];
    must(p, 'gone', 'You are no longer in this match');
    return p;
  }
  squad(id: string): Squad {
    const s = this.state.squads[id];
    must(s, 'gone', 'That squad no longer exists');
    return s;
  }
  members(squadId: string): Player[] {
    return Object.values(this.state.players)
      .filter((p) => p.squadId === squadId)
      .sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
  }
  station(id: string): Checkpoint {
    const c = this.stationIndex.get(id);
    must(c, 'no_station', 'That station does not exist');
    return c;
  }
  findStation(id: string): Checkpoint | undefined { return this.stationIndex.get(id); }
  zoneRef(zoneId: string): ZoneRef { return this.zoneIndex.get(zoneId)!; }
  findZone(zoneId: string): Zone | undefined { return this.zoneIndex.get(zoneId)?.zone; }
  floorOf(zoneId: string): Floor { return this.zoneRef(zoneId).floor; }
  zoneOf(station: Checkpoint): Zone { return this.zoneRef(station.zoneId).zone; }
  zones(): Zone[] { return [...this.zoneIndex.values()].map((z) => z.zone); }
  qrNumber(station: Checkpoint): number { return this.numbers.get(station.id)!; }
  qrName(station: Checkpoint): string { return `QR ${this.qrNumber(station)}`; }
  /** Matches from before had no seed of their own. */
  get seed(): string { return this.state.seed ?? this.state.secret; }
  missionsAt(stationId: string): MissionDef[] { return (this.missionIndex.get(stationId) ?? []).filter((m) => m.enabled); }
  mission(id: string): MissionDef | undefined { return this.content.campus.missions.find((m) => m.id === id); }

  zoneOpen(zone: Zone): boolean {
    if (zone.kind !== 'play' || zone.approved === false) return false;
    const { status, timeline } = this.state;
    if (status === 'finale' || status === 'ended') return zone.core;
    if (zone.closesAtRing === 0) return true;
    return !timeline?.rings.some((r) => r.closed && r.number >= zone.closesAtRing);
  }
  /** Zones assigned to a ring that this match does not use close at the finale, like ring 0. */
  zoneClosesAt(zone: Zone): number | null {
    const { timeline } = this.state;
    if (!timeline || zone.kind !== 'play' || zone.core) return null;
    return timeline.rings.find((r) => r.number === zone.closesAtRing)?.at ?? timeline.finaleAt;
  }
  stationOpen(station: Checkpoint): boolean {
    return station.enabled && inPlay(station, this.zoneOf(station)) && !this.state.shutStations.includes(station.id) && this.zoneOpen(this.zoneOf(station));
  }
  openStations(): Checkpoint[] { return this.content.campus.checkpoints.filter((c) => this.stationOpen(c)); }

  /** Where a player has recently proved to be, or null once the check-in has lapsed or the station has closed. */
  presence(p: Player): { station: Checkpoint; zone: Zone; until: number } | null {
    if (!p.presence || p.presence.until <= this.clock) return null;
    const station = this.stationIndex.get(p.presence.stationId);
    if (!station || !this.stationOpen(station)) return null;
    return { station, zone: this.zoneOf(station), until: p.presence.until };
  }
  present(squadId: string, stationId: string): Player[] {
    return this.members(squadId).filter((m) => m.hp > 0 && this.presence(m)?.station.id === stationId);
  }
  /** True when nobody can act in this role: the seat is empty, or its player has been offline for a while. */
  roleAbsent(squadId: string, role: Role): boolean {
    const holder = this.members(squadId).find((m) => m.role === role);
    return !holder || (holder.offlineSince !== null && this.clock - holder.offlineSince > ABSENT_AFTER_MS);
  }
  minPresent(squadId: string, wanted: number): number {
    const available = ROLES.filter((role) => !this.roleAbsent(squadId, role)).length;
    return Math.max(1, Math.min(wanted, available));
  }

  /* ---------- Shared helpers ---------- */

  score(squad: Squad, points: number): void { squad.score = Math.max(0, squad.score + points); }

  giveItem(squad: Squad, kind: ItemKind): boolean {
    const held = Object.values(squad.items).reduce((a, b) => a + b, 0);
    if (held >= MAX_ITEMS) return false;
    squad.items[kind] = (squad.items[kind] ?? 0) + 1;
    return true;
  }

  requireActive(p: Player): void {
    must(!this.paused, 'paused', this.state.emergency ? 'The Game Master has stopped play' : 'The match is paused');
    must(this.playing, 'not_live', 'Wait for the operation to go live');
    must(p.hp > 0, 'down', 'You are knocked out. Wait to recover');
  }
  requirePresence(p: Player): { station: Checkpoint; zone: Zone; until: number } {
    const here = this.presence(p);
    must(here, 'no_presence', 'Scan a station first');
    return here;
  }
  requireRole(p: Player, role: Role): void {
    must(p.role === role, 'wrong_role', `Only ${ROLE_INFO[role].name} can do that`);
  }

  /** For duties that teammates may take over while the player in that role is missing. */
  requireRoleOrStandIn(p: Player, role: Role): void {
    must(p.role === role || this.roleAbsent(p.squadId, role), 'wrong_role', `Only ${ROLE_INFO[role].name} can do that`);
  }

  /* ---------- Lobby ---------- */

  join(input: JoinInput): Player {
    const s = this.state;
    must(s.status !== 'ended', 'ended', 'This match has finished');
    const lobby = s.status === 'lobby';
    must(lobby || (s.config.lateJoin && s.status !== 'finale'), 'closed', 'This match has already started');
    must(!Object.values(s.players).some((p) => same(p.name, input.name)), 'name_taken', 'Someone is already using that name');

    let squad: Squad;
    if (input.squad.mode === 'create') {
      const { name } = input.squad;
      must(lobby, 'closed', 'New squads can only form in the lobby');
      const squads = Object.values(s.squads);
      must(squads.length < MAX_SQUADS, 'full', `This match is full at ${MAX_SQUADS} squads`);
      must(!squads.some((q) => same(q.name, name)), 'squad_taken', 'That squad name is taken');
      squad = newSquad(name, Math.max(0, ...squads.map((q) => q.number ?? 0)) + 1);
      s.squads[squad.id] = squad;
    } else {
      const { code } = input.squad;
      const found = Object.values(s.squads).find((q) => q.code === code);
      must(found, 'no_squad', 'No squad uses that code');
      squad = found;
      const taken = this.members(squad.id);
      must(taken.length < SQUAD_SIZE, 'squad_full', 'That squad already has four members');
      must(!taken.some((m) => m.role === input.role), 'role_taken', `${squad.name} already has ${ROLE_INFO[input.role].name}`);
    }
    const player = newPlayer(squad.id, input.name, input.role, s.config);
    player.offlineSince = this.clock;
    s.players[player.id] = player;
    this.emit({ squadId: squad.id }, 'join', `${player.name} joined as ${ROLE_INFO[player.role].name}`);
    return player;
  }

  setOnline(playerId: string, online: boolean, wall = 0): void {
    const p = this.state.players[playerId];
    if (!p || p.online === online) return;
    p.online = online;
    p.offlineSince = online ? null : this.clock;
    p.seenAt = wall || p.seenAt;
  }

  removePlayer(p: Player): void {
    delete this.state.players[p.id];
    if (this.members(p.squadId).length === 0) delete this.state.squads[p.squadId];
  }

  startProblems(): string[] {
    const { config } = this.state;
    const { campus } = this.content;
    return [
      ...campusProblems(campus, config.ringPercents.length), ...readiness.rosterProblems(this),
      ...(campus.checkpoints.length ? this.passPlan().problems : []), ...crowd.capacityPlan(this).problems,
    ];
  }

  /** Worked out again only when the map or the rules have changed. */
  passPlan(): PassPlan {
    const { campus } = this.content;
    const { config } = this.state;
    if (this.planned?.campus !== campus || this.planned.config !== config) this.planned = { campus, config, plan: passPlan(campus, config) };
    return this.planned.plan;
  }
  private planned: { campus: Campus; config: GameConfig; plan: PassPlan } | null = null;

  mustShare(p: Player): boolean { return this.state.config.hunt && this.state.config.locationRequired && !p.excused; }

  /* ---------- Player commands ---------- */

  command(playerId: string, c: PlayerCommand, wall: number): unknown {
    this.tick(wall);
    const p = this.player(playerId);
    p.seenAt = wall;
    const squad = this.squad(p.squadId);
    switch (c.type) {
      case 'ready': return readiness.getReady(this, p, c.ready);
      case 'check':
        p.check = { camera: c.camera, at: this.clock };
        // Losing the camera before the start takes the green light away again.
        if (this.state.status === 'lobby' && readiness.readinessApplies(this) && readiness.issuesOf(this, p).some((i) => i.key === 'scanner' || i.key === 'shooter')) p.ready = false;
        return { note: c.camera === 'ok' ? 'Your camera works' : 'Your camera is not available' };
      case 'ack':
        must(this.paused, 'not_paused', 'Play has resumed');
        p.ackAt = this.state.pausedWall!;
        return { note: 'The Game Master can see that you have stopped' };
      case 'target':
        p.noTarget = !c.on;
        return { note: c.on ? 'Rivals can aim at your badge' : 'Nobody can aim at you, and you cannot shoot' };
      case 'role': {
        must(this.state.status === 'lobby', 'started', 'Roles are locked once the match starts');
        const holder = this.members(squad.id).find((m) => m.role === c.role && m.id !== p.id);
        must(!holder, 'role_taken', `${holder?.name} is ${ROLE_INFO[c.role].name}`);
        p.role = c.role;
        p.ready = false;
        return { note: `You are ${ROLE_INFO[c.role].name}` };
      }
      case 'leave':
        must(this.state.status === 'lobby' || this.state.status === 'ended', 'started', 'Ask the Game Master to remove you during a match');
        if (this.state.status === 'lobby') this.removePlayer(p);
        return { note: 'You left the squad' };
      case 'scan': return this.scan(p, squad, c.code, c.position, wall);
      case 'locate': return hunt.locate(this, p, c.on, c.position, c.consent, wall);
      case 'bindBadge': return this.bindBadge(p, c.code);
      case 'badge': return this.liveBadge(p);
      case 'mission.start': return missions.start(this, p, squad, c.missionId);
      case 'mission.submit': return missions.submit(this, p, squad, c.missionId, c.answer);
      case 'fire': return combat.fire(this, p, squad, c.badge, c.at);
      case 'reload': return combat.reload(this, p);
      case 'heal': return combat.heal(this, p, c.targetId);
      case 'revive': return combat.revive(this, p, c.targetId);
      case 'help': return combat.helpUp(this, p, c.targetId);
      case 'catchup.start': return extras.startCatchUp(this, p, squad);
      case 'side.start': return extras.startSide(this, p, squad);
      case 'event.start': return events.startTransmission(this, p, squad, c.eventId);
      case 'event.confirm': return events.confirmSync(this, p, squad, c.eventId);
      case 'event.answer': return events.answerInstead(this, p, squad, c.eventId, c.answer);
      case 'event.hint': return events.buyEventHint(this, p, squad, c.eventId);
      case 'recover': return combat.solveRecovery(this, p, c.answer);
      case 'pulse': return combat.pulse(this, p, squad);
      case 'order': return roles.giveOrder(this, p, squad, c.order);
      case 'mark': return roles.markTarget(this, p, squad, c.stationId);
      case 'hint': return roles.buyHint(this, p, squad, c.missionId);
      case 'override': return roles.overrideLocks(this, p, squad);
      case 'support.start': return roles.startSupport(this, p, squad);
      case 'support.submit': return roles.submitSupport(this, p, squad, c.answer);
      case 'item': return this.useItem(p, squad, c.item, c.targetId, c.missionId);
      case 'drop.claim': {
        this.requireActive(p);
        return operations.claimDrop(this, p, squad, c.dropId);
      }
      case 'broadcast': return operations.solveBroadcast(this, p, squad, c.answer);
      case 'core.submit': return operations.submitCore(this, p, squad, c.answer);
      case 'core.sync': return operations.syncCore(this, p, squad);
      case 'hazard': {
        const station = this.presence(p)?.station.label ?? null;
        must(this.state.hazards.filter((h) => h.playerId === p.id && !h.cleared).length < 3, 'too_many', 'The Game Master already has your reports');
        this.state.hazards.push({ id: newId(), at: this.clock, playerId: p.id, player: p.name, station, message: c.message, cleared: false });
        this.emit({ host: true }, 'hazard', `Safety report from ${p.name}${station ? ` at ${station}` : ''}: ${c.message}`, 'bad');
        return { note: 'The Game Master has been told' };
      }
    }
  }

  /** Changes nothing, so it can be answered without saving. */
  liveBadge(p: Player): { token: string; expiresInMs: number } {
    must(this.state.config.shooter, 'no_shooter', 'There are no target badges in this match');
    must(this.state.config.badgeMode !== 'printed', 'printed_only', 'This match uses printed badges');
    return signLiveBadge(this.state.secret, p.id, this.clock, this.state.config.badgeRotationSec * 1000);
  }

  private scan(p: Player, squad: Squad, text: string, position: { lat: number; lng: number; accuracyM: number } | undefined, wall: number): unknown {
    const s = this.state;
    must(!this.paused, 'paused', 'The match is paused');
    must(s.status === 'deploy' || this.playing, 'not_live', 'Stations open when the match starts');
    must(p.hp > 0, 'down', 'You are knocked out. Wait to recover');
    must(!this.mustShare(p) || p.sharing, 'location_off', 'Turn on location to keep playing');
    must(p.scanLockedUntil <= this.clock, 'scan_locked', 'Too many wrong codes. Wait a moment');
    const id = this.codeIndex.get(stripPrefix(text, STATION_PREFIX));
    if (!id) {
      p.badScans += 1;
      if (p.badScans >= 5) {
        p.badScans = 0;
        p.scanLockedUntil = this.clock + 30_000;
        this.emit({ host: true }, 'suspicious', `${p.name} entered five wrong station codes in a row`, 'warn');
      }
      must(false, 'bad_code', 'That is not a station code');
    }
    const station = this.station(id);
    must(this.stationOpen(station), 'closed', `${station.label} is closed`);
    if (s.status === 'deploy') {
      must(squad.spawnId, 'no_spawn', 'Your spawn has closed. Wait for the match to go live, then start at any open station');
      must(squad.spawnId === station.id, 'wrong_spawn', `Your squad deploys at ${this.station(squad.spawnId).label}`);
      const opens = (squad.wave ?? 0) * (s.timeline!.waveMs ?? 0);
      must(this.clock >= opens, 'wait_turn', `Another group is on its way there first. Your group starts walking in ${Math.ceil((opens - this.clock) / 60_000)} min`);
    }
    must(p.lastStationId === station.id || p.nextStationAt <= this.clock, 'too_soon', 'Take your time. Walk over and scan again in a few seconds');

    let locationChecked = false;
    if (station.geo && position && position.accuracyM <= 150) {
      const away = metresBetween(position, station.geo);
      if (away > station.geo.radiusM + position.accuracyM) {
        this.emit({ host: true }, 'suspicious', `${p.name} scanned ${station.label} but their phone reports being elsewhere`, 'warn');
        must(false, 'far_away', `Your phone’s location does not match ${station.label}`);
      }
      locationChecked = true;
    }

    // The Core has to take everyone who qualified, so it only ever warns.
    const crowded = p.presence?.stationId !== station.id && s.status !== 'deploy' && crowd.isFull(this, station);
    must(!crowded || s.config.crowdRule !== 'block' || this.zoneOf(station).core, 'crowded', 'This spot is full right now, going by recent scans. Try another QR code');

    p.badScans = 0;
    p.scannedAt = this.clock;
    p.presence = { stationId: station.id, until: Math.max(this.clock, s.timeline!.liveAt) + s.config.presenceSec * 1000 };
    if (p.lastStationId !== station.id) p.stats.stations += 1;
    p.lastStationId = station.id;
    if (s.config.hunt) { hunt.placeAtStation(this, p, station); radar.trackScan(this, p, station, position, wall); }
    p.nextStationAt = this.clock + s.config.minTravelSec * 1000;

    const notes = [`Checked in at ${station.label}`, ...(crowded ? ['It is full here. Leave some room, or try another QR code'] : [])];
    if (s.status === 'deploy' && !p.deployed) {
      p.deployed = true;
      this.score(squad, s.config.points.deployment);
      notes.push(`+${s.config.points.deployment} for deploying on time`);
    }
    if (!squad.visited.includes(station.id)) {
      squad.visited.push(station.id);
      this.score(squad, s.config.points.checkIn);
      notes.push(`New station +${s.config.points.checkIn}`);
      if (station.loot) {
        const item = operations.randomItem(this);
        if (this.giveItem(squad, item)) notes.push(`Found: ${ITEM_INFO[item].name}`);
      }
    }
    if (this.playing) {
      notes.push(...events.onScan(this, squad, station.id));
      notes.push(...missions.advanceRelays(this, squad, station.id));
      for (const drop of s.drops) {
        if (drop.stationId === station.id && drop.left > 0 && drop.until > this.clock && !drop.claimedBy.includes(squad.id)) {
          notes.push((operations.claimDrop(this, p, squad, drop.id) as { note: string }).note);
        }
      }
    }
    this.emit({ squadId: squad.id }, 'scan', `${p.name}: ${notes.join('. ')}`, 'info', { playerId: p.id, stationId: station.id, locationChecked });
    return { note: notes.join('. '), stationId: station.id };
  }

  private bindBadge(p: Player, text: string): unknown {
    must(this.state.config.shooter, 'no_shooter', 'There are no target badges in this match');
    must(this.state.config.badgeMode !== 'live', 'live_only', 'This match does not use printed badges');
    const code = stripPrefix(text, TAG_PREFIX);
    const number = this.content.badgeTags[code];
    must(number !== undefined, 'bad_code', 'That is not a printed badge');
    must(!p.badgeTag || p.badgeTag === code, 'has_badge', 'You already have a badge. Ask the Game Master to change it');
    const holder = Object.values(this.state.players).find((q) => q.badgeTag === code && q.id !== p.id);
    must(!holder, 'badge_taken', `Badge ${number} belongs to someone else`);
    p.badgeTag = code;
    return { note: `Badge ${number} is yours. Wear it where it can be seen` };
  }

  private useItem(p: Player, squad: Squad, kind: ItemKind, targetId?: string, missionId?: string): unknown {
    this.requireActive(p);
    must((squad.items[kind] ?? 0) > 0, 'no_item', `Your squad has no ${ITEM_INFO[kind].name.toLowerCase()}`);
    const owner = ITEM_INFO[kind].role;
    if (owner) this.requireRoleOrStandIn(p, owner);
    let note = '';
    if (kind === 'medkit' || kind === 'shield') {
      const here = this.requirePresence(p);
      const target = this.state.players[targetId ?? p.id];
      must(target && target.squadId === squad.id, 'bad_target', 'Choose someone in your squad');
      must(target.hp > 0, 'down', `${target.name} needs reviving first`);
      must(this.presence(target)?.zone.id === here.zone.id, 'not_here', `${target.name} is not checked in here`);
      if (kind === 'medkit') {
        must(target.hp < this.state.config.maxHp, 'full_hp', `${target.name} has full health`);
        target.hp = Math.min(this.state.config.maxHp, target.hp + 25);
        note = `${target.name} is at ${target.hp} HP`;
      } else {
        must(target.shield === 0, 'has_shield', `${target.name} already has a shield`);
        target.shield = 25;
        note = `${target.name} is shielded`;
      }
    } else if (kind === 'ammo') {
      const shooter = this.members(squad.id).find((m) => m.role === SHOOTER);
      must(shooter, 'no_shooter', `Nobody in your squad is ${ROLE_INFO[SHOOTER].name}`);
      must(shooter.ammo < this.state.config.ammo, 'full_ammo', `${shooter.name} is fully loaded`);
      shooter.ammo = this.state.config.ammo;
      note = `${shooter.name} is fully loaded`;
    } else if (kind === 'pulse') {
      const scout = this.members(squad.id).find((m) => m.role === 'scout');
      must(scout && scout.pulseAt > this.clock, 'charged', 'The pulse is already charged');
      scout.pulseAt = this.clock;
      note = 'Pulse recharged';
    } else {
      note = roles.revealHint(squad, missionId);
    }
    squad.items[kind] = squad.items[kind]! - 1;
    this.emit({ squadId: squad.id }, 'item', `${p.name} used a ${ITEM_INFO[kind].name}. ${note}`, 'good');
    return { note };
  }

  /* ---------- Host commands ---------- */

  host(c: HostCommand, wall: number): unknown {
    this.tick(wall);
    const s = this.state;
    switch (c.type) {
      case 'config': {
        must(s.status === 'lobby', 'started', 'Rules are locked once the match starts');
        const old = s.config;
        s.config = GameConfigSchema.parse(c.config);
        const stricter = old.hunt !== s.config.hunt || old.shooter !== s.config.shooter || old.locationRequired !== s.config.locationRequired || old.practice !== s.config.practice;
        for (const p of Object.values(s.players)) {
          p.hp = s.config.maxHp;
          p.ammo = s.config.ammo;
          if (stricter) readiness.recheck(p, { phone: false });
        }
        return { note: 'Rules saved' };
      }
      case 'start': {
        must(s.status === 'lobby', 'started', 'The match has already started');
        const problems = this.startProblems();
        must(problems.length === 0, 'not_ready', problems.join(' '));
        const unready = readiness.notReady(this);
        must(unready.length === 0 || c.override, 'not_ready', `Not ready yet: ${unready.slice(0, 8).map(({ player, issues }) => `${player.name} (${issues.map((i) => i.text.toLowerCase()).join(', ')})`).join('. ')}${unready.length > 8 ? `, and ${unready.length - 8} more` : ''}`);
        if (c.override && unready.length) readiness.override(this, c.override);
        this.begin(wall);
        return { note: 'Deployment has begun' };
      }
      case 'pause':
      case 'emergency': {
        must(s.timeline && s.status !== 'ended', 'not_running', 'No match is running');
        const emergency = c.type === 'emergency';
        must(!this.paused || (emergency && !s.emergency), 'paused', 'The match is already paused');
        s.pausedWall ??= wall;
        s.emergency = emergency;
        s.pauseMessage = emergency ? c.message || 'Stop where you are. Wait for instructions from the Game Master.' : '';
        this.emit({ all: true }, c.type, emergency ? `EMERGENCY STOP. ${s.pauseMessage}` : 'The match is paused', 'bad');
        return { note: emergency ? 'Play is stopped on every phone' : 'Match paused' };
      }
      case 'resume':
        must(this.paused, 'not_paused', 'The match is not paused');
        s.pausedTotal += Math.max(0, wall - s.pausedWall!);
        s.pausedWall = null;
        s.emergency = false;
        s.pauseMessage = '';
        this.emit({ all: true }, 'resume', 'The match has resumed', 'good');
        return { note: 'Match resumed' };
      case 'end':
        must(s.timeline && s.status !== 'ended', 'not_running', 'No match is running');
        operations.endMatch(this);
        return { note: 'Match ended' };
      case 'skipDeployment':
        must(s.status === 'deploy' && !this.paused, 'not_deploying', 'Deployment is not running');
        operations.shiftTimeline(this, this.clock - s.timeline!.liveAt);
        operations.advanceTimeline(this);
        return { note: 'The operation is live' };
      case 'startFinale':
        must(s.status === 'live' && !this.paused, 'not_live', 'The finale can only start from live play');
        operations.startFinaleNow(this);
        return { note: 'The finale has begun' };
      case 'scanPass': return hunt.scanPass(this, c.code);
      case 'givePass': {
        const squad = this.squad(c.squadId);
        must(s.config.hunt && this.playing && !s.challengeAt, 'not_live', 'Passes can be given until the final challenge starts');
        must(!squad.pass, 'already', `${squad.name} already has a pass`);
        hunt.grantPass(this, squad, 'host', c.reason);
        return { note: `${squad.name} has a pass. Scan it at the Core` };
      }
      case 'startChallenge':
        must(s.config.hunt && s.status === 'finale' && !this.paused, 'not_finale', 'The final challenge starts once the zone has closed around the Core');
        must(!s.challengeAt, 'started', 'The final challenge has already started');
        must(Object.values(s.squads).some((q) => q.pass?.scanned), 'no_pass', 'Scan at least one pass first');
        hunt.startChallenge(this);
        return { note: 'The final challenge has started' };
      case 'excuseLocation': {
        const p = this.player(c.playerId);
        p.excused = c.excused;
        if (!c.excused && !p.sharing) p.ready = false;
        return { note: c.excused ? `${p.name} can play without sharing location` : `${p.name} has to share location again` };
      }
      case 'allowTyping': {
        const p = this.player(c.playerId);
        p.typed = c.allowed;
        if (!c.allowed && p.check?.camera !== 'ok') p.ready = false;
        return { note: c.allowed ? `${p.name} can type the code under each QR` : `${p.name} has to scan again` };
      }
      case 'event.plan':
        must(s.status === 'live' && !this.paused, 'not_live', 'Events only run during live play');
        return { note: events.plan(this, c) };
      case 'event.cancel': return { note: events.cancelEvent(this, c.eventId) };
      case 'event.review': return { note: events.review(this, c.photoId, c.approve, c.reason) };
      case 'quiet': {
        must(s.config.shooter && s.timeline && s.status !== 'ended', 'no_shooter', 'There is no shooting in this match');
        const zone = c.zoneId === null ? null : this.findZone(c.zoneId);
        must(zone !== undefined, 'no_zone', 'That zone does not exist');
        const from = this.clock + c.startsInSec * 1000;
        s.quiet = [...(s.quiet ?? []).filter((q) => q.until > this.clock), { id: newId(), zoneId: c.zoneId, from, until: from + c.lengthSec * 1000 }];
        const where = zone ? `in ${zone.name}` : 'anywhere';
        this.emit({ all: true }, 'quiet', c.startsInSec ? `No shooting ${where} from minute ${Math.ceil((from - s.timeline.liveAt) / 60_000)}, for ${Math.round(c.lengthSec / 60)} min` : `No shooting ${where} for the next ${Math.max(1, Math.round(c.lengthSec / 60))} min`, 'warn');
        return { note: `No shooting ${where}` };
      }
      case 'quiet.end':
        s.quiet = (s.quiet ?? []).filter((q) => q.id !== c.quietId);
        return { note: 'Shooting is allowed there again' };
      case 'triggerEvent':
        must(s.status === 'live' && !this.paused, 'not_live', 'Events only run during live play');
        return { note: operations.triggerEvent(this, c.kind, c.checkpointId) };
      case 'setCheckpoint': {
        const station = this.station(c.checkpointId);
        const shut = new Set(s.shutStations);
        if (c.enabled) shut.delete(station.id);
        else shut.add(station.id);
        s.shutStations = [...shut];
        if (!c.enabled) {
          operations.clearClosedPresence(this);
          missions.cancelImpossible(this);
          events.run(this);
          crowd.moveFromClosedSpawns(this);
        }
        this.emit({ all: true }, 'station', `${hunt.publicName(this, station)} is now ${c.enabled ? 'open' : 'closed'}`, c.enabled ? 'info' : 'warn');
        return { note: `${station.label} ${c.enabled ? 'opened' : 'closed'}` };
      }
      case 'announce':
        this.emit({ all: true }, 'announce', c.message, 'warn');
        return { note: 'Sent to every phone' };
      case 'kick': {
        const p = this.player(c.playerId);
        this.removePlayer(p);
        return { note: `${p.name} was removed` };
      }
      case 'movePlayer': {
        const p = this.player(c.playerId);
        const to = this.squad(c.squadId);
        const others = this.members(to.id).filter((m) => m.id !== p.id);
        must(others.length < SQUAD_SIZE, 'squad_full', `${to.name} is full`);
        must(!others.some((m) => m.role === c.role), 'role_taken', `${to.name} already has ${ROLE_INFO[c.role].name}`);
        const from = p.squadId;
        p.squadId = to.id;
        p.role = c.role;
        p.ready = false;
        if (from !== to.id && this.members(from).length === 0) delete s.squads[from];
        this.emit({ playerId: p.id }, 'moved', `You are now ${ROLE_INFO[p.role].name} in ${to.name}`, 'warn');
        return { note: `${p.name} moved to ${to.name}` };
      }
      case 'adjustScore': {
        const squad = this.squad(c.squadId);
        this.score(squad, c.points);
        this.emit({ squadId: squad.id }, 'adjust', `Game Master: ${c.points > 0 ? '+' : ''}${c.points} points. ${c.reason}`, 'warn');
        return { note: `${squad.name} is on ${squad.score}` };
      }
      case 'restorePlayer': {
        const p = this.player(c.playerId);
        p.hp = s.config.maxHp;
        p.ammo = s.config.ammo;
        p.recoverAt = null;
        p.recovery = null;
        this.emit({ playerId: p.id }, 'restored', 'The Game Master restored you', 'good');
        return { note: `${p.name} restored` };
      }
      case 'releaseBadge': {
        const p = this.player(c.playerId);
        p.badgeTag = null;
        return { note: `${p.name} can link a new badge` };
      }
      case 'clearHazard': {
        const hazard = s.hazards.find((h) => h.id === c.hazardId);
        must(hazard, 'gone', 'That report no longer exists');
        hazard.cleared = true;
        return { note: 'Report cleared' };
      }
    }
  }

  private begin(wall: number): void {
    const s = this.state;
    const { config } = s;
    s.startedWall = wall;
    this.clock = 0;
    const liveAt = config.deploymentSec * 1000;
    const length = config.durationMin * 60_000;
    s.timeline = {
      liveAt,
      rings: config.ringPercents.map((percent, i) => ({ number: i + 1, at: liveAt + (length * percent) / 100, warned: false, closed: false })),
      finaleAt: liveAt + (length * config.finalePercent) / 100,
      endAt: liveAt + length,
    };
    s.nextEventAt = liveAt + config.eventEverySec * 1000;
    s.status = 'deploy';
    // Presence and cooldown clocks only make sense from here on.
    for (const p of Object.values(s.players)) p.offlineSince = p.online ? null : 0;

    operations.deploy(this);
    const groups = Math.max(...Object.values(s.squads).map((q) => q.wave ?? 0)) + 1;
    this.emit({ all: true }, 'deploy', groups > 1 ? 'Deployment has begun. Squads go in groups. Your screen says when it is your turn to walk' : 'Deployment has begun. Walk to your spawn station and scan it', 'warn');
  }

  /* ---------- Standings ---------- */

  board(): BoardRow[] {
    const rows = Object.values(this.state.squads).map((q) => ({
      squadId: q.id, name: q.name, score: q.score, players: this.members(q.id).length, knockouts: q.knockouts, core: q.core?.place ?? null, rank: 0,
    }));
    const place = (r: BoardRow) => r.core ?? Number.POSITIVE_INFINITY;
    const byCore = (a: BoardRow, b: BoardRow) => (place(a) === place(b) ? 0 : place(a) - place(b));
    const order = (a: BoardRow, b: BoardRow) => b.score - a.score || byCore(a, b) || b.knockouts - a.knockouts;
    rows.sort((a, b) => order(a, b) || a.name.localeCompare(b.name));
    rows.forEach((row, i) => {
      const above = rows[i - 1];
      row.rank = above && order(above, row) === 0 ? above.rank : i + 1;
    });
    return rows;
  }

  results(endedAt: Date): MatchResults {
    const s = this.state;
    return {
      matchId: s.id, code: s.code, endedAt: endedAt.toISOString(), practice: s.config.practice, campusName: this.content.campus.name,
      durationMin: s.timeline ? Math.round(Math.max(0, this.clock - s.timeline.liveAt) / 60_000) : 0,
      board: this.board(),
      players: Object.values(s.players).map((p) => ({ name: p.name, role: p.role, squad: s.squads[p.squadId]!.name, stats: p.stats })),
    };
  }
}

/** Fills in what a match saved by an earlier version does not have yet. Everything it does have is kept. */
function upgrade(state: MatchState): MatchState {
  const { config } = state;
  if (config.points.hint === undefined || config.postTags === undefined || config.hunt === undefined || config.shooter === undefined || config.challengeCooldownSec === undefined || config.helpUp === undefined) state.config = GameConfigSchema.parse(config);
  let last = Math.max(0, ...Object.values(state.squads).map((q) => q.number ?? 0));
  for (const squad of Object.values(state.squads)) squad.number ??= (last += 1);
  // Puzzles that this version cannot draw or check any more. The squad simply starts that mission again.
  for (const squad of Object.values(state.squads)) {
    for (const [id, m] of Object.entries(squad.missions)) if (m.puzzle && ('roleAnswers' in m.puzzle || (m.puzzle.board && !BOARD_KINDS.has(m.puzzle.board.kind)))) delete squad.missions[id];
    if (squad.core && squad.core.stage !== 'captured' && !BOARD_KINDS.has(squad.core.puzzle.board?.kind ?? '')) squad.core = operations.newCore(secureRandom);
  }
  // A place that an earlier version kept has no time on it, and nobody has agreed to keep it for longer.
  for (const p of Object.values(state.players)) if (p.sharing === false) { if (p.spot?.gps) p.spot = null; if (p.place?.gps) p.place = null; }
  return state;
}

const same = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();
