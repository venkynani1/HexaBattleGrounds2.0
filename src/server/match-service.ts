import type { Campus } from '../shared/campus.ts';
import { GameConfigSchema, defaultConfig } from '../shared/config.ts';
import type { GameConfig } from '../shared/config.ts';
import type { Ack, BoardRow, CampusView, HostCommand, HostView, JoinInput, MatchResults, Notice, PersonPatch, PlayerCommand, PlayerView } from '../shared/protocol.ts';
import type { Repo } from './db/repo.ts';
import { createMatch, Engine, newPlayer, newSquad } from './engine/engine.ts';
import { newId, newSecret } from './engine/ids.ts';
import { addPhoto, checkEntry } from './engine/events.ts';
import { checkPhotographer, clearPhoto, setPhoto } from './engine/photo.ts';
import { recheck } from './engine/readiness.ts';
import { must } from './engine/state.ts';
import type { GameEvent, MatchContent, MatchState } from './engine/state.ts';
import { campusView, hostView, playerView } from './engine/view.ts';
import { people } from './engine/radar.ts';
import { describeError } from './errors.ts';

export interface PlayerLink {
  view(patch: Partial<PlayerView>): void;
  campus(campus: CampusView): void;
  board(rows: BoardRow[]): void;
  /** Positions that changed. `all` replaces everything the phone had. */
  people(rows: PersonPatch[], all: boolean): void;
  notice(notice: Notice): void;
  close(reason: 'replaced' | 'removed' | 'new_match'): void;
  /** Hangs up in a way that makes the phone connect again. */
  retry(): void;
}
export interface HostLink {
  view(view: HostView): void;
  notice(notice: Notice): void;
}

export const PUSH_DELAY_MS = 200;
const SAVE_DELAY_MS = 2_000;
const TICK_MS = 1_000;
/** What a player would be right to be angry about losing. It is on disk before the phone hears that it counted. */
const PROGRESS: ReadonlySet<PlayerCommand['type']> = new Set<PlayerCommand['type']>([
  'scan', 'mission.start', 'mission.submit', 'core.submit', 'core.sync', 'catchup.start', 'side.start', 'event.start', 'event.confirm', 'event.answer', 'event.hint', 'hint', 'drop.claim', 'broadcast', 'support.submit', 'item',
]);
/** The rules can make this slower, together with the map, to save data. */
const BOARD_EVERY_MS = 2_000;
/** After a longer outage than this, people have probably wandered off. The host decides when to go on. */
export const AUTO_RESUME_MS = 5 * 60_000;

const REMEMBERED = 32;

export interface Connection { link: PlayerLink; sent: Map<string, string> }

/** The next lobby. Keeping squads carries people, roles, codes and badges over, with fresh health and scores. */
export function nextMatch(old: MatchState, rules: GameConfig, keepSquads: boolean, content: MatchContent): Engine {
  const next = new Engine(createMatch(rules), content);
  if (!keepSquads) return next;
  for (const squad of Object.values(old.squads)) next.state.squads[squad.id] = { ...newSquad(squad.name, squad.number!), id: squad.id, code: squad.code, photo: squad.photo ?? null };
  for (const p of Object.values(old.players)) {
    next.state.players[p.id] = {
      ...newPlayer(p.squadId, p.name, p.role, rules), id: p.id, badgeTag: p.badgeTag, sharing: p.sharing, consent: p.consent, excused: p.excused, typed: p.typed, check: p.check, noTarget: p.noTarget, online: p.online, offlineSince: p.online ? null : 0,
    };
  }
  next.state.code = old.code;
  return next;
}

/** Connects one running match to its players, its host and the database. */
export class MatchService {
  engine!: Engine;
  readonly repo: Repo;
  protected readonly now: () => number;
  protected players = new Map<string, Connection>();
  protected hosts = new Set<HostLink>();
  protected pending: GameEvent[] = [];
  /** Answers already given, per player. */
  protected answered = new Map<string, Map<string, Ack>>();
  protected dirty = false;
  protected saving: Promise<void> = Promise.resolve();
  protected saveTimer: NodeJS.Timeout | null = null;
  protected pushTimer: NodeJS.Timeout | null = null;
  protected tickTimer: NodeJS.Timeout | null = null;
  protected lastBoard = '';
  protected lastBoardAt = 0;
  protected boardTimer: NodeJS.Timeout | null = null;
  protected sentPeople = new Map<string, Map<string, string>>();
  protected lastPeopleAt = 0;
  protected peopleTimer: NodeJS.Timeout | null = null;
  /** Players whose own position is on other phones right now. */
  protected shown = new Set<string>();
  protected noticeId = 0;
  protected results: MatchResults | null = null;
  readonly metrics = { commands: 0, rejected: 0, pushes: 0, pushMsMax: 0, pushMsTotal: 0, saves: 0, saveErrors: 0, saveMsMax: 0, /** Bytes of the match read from and written to a shared database. */ readBytes: 0, writtenBytes: 0 };

  constructor(repo: Repo, now: () => number = Date.now) {
    this.repo = repo;
    this.now = now;
  }

  async start(): Promise<void> {
    const stored = await this.repo.latestMatch();
    if (stored) {
      this.engine = new Engine(stored.state, stored.content ?? (await this.freshContent()));
      this.resumeAfterRestart(stored.savedAt.getTime());
    } else {
      this.engine = new Engine(createMatch(defaultConfig()), await this.freshContent());
      await this.repo.createMatch(this.engine.state);
    }
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
  }

  protected resumeAfterRestart(savedAt: number): void {
    const s = this.engine.state;
    for (const p of Object.values(s.players)) p.online = false;
    if (!s.timeline || s.status === 'ended') return;
    this.engine.makeUpFor(savedAt, this.now(), AUTO_RESUME_MS);
    for (const p of Object.values(s.players)) p.offlineSince = this.engine.clock;
    this.changed();
  }

  async stop(): Promise<void> {
    if (this.tickTimer) clearInterval(this.tickTimer);
    for (const t of [this.pushTimer, this.saveTimer, this.boardTimer, this.peopleTimer]) if (t) clearTimeout(t);
    this.saveTimer = null;
    this.dirty = true;
    await this.save();
  }

  protected async freshContent(): Promise<MatchContent> {
    const [{ campus }, stationCodes, badgeTags] = await Promise.all([this.repo.loadCampus(), this.repo.stationCodes(), this.repo.badgeTags()]);
    return { campus, stationCodes, badgeTags };
  }

  /** Lobby matches follow edits to the campus. Once started, a match keeps the campus it started with. */
  async refreshContent(): Promise<void> {
    if (this.engine.state.status !== 'lobby') return;
    const content = await this.freshContent();
    if (this.engine.state.status !== 'lobby') return;
    this.engine.setContent(content);
    this.sendCampus();
    this.changed();
  }

  protected sendCampus(): void {
    const view = campusView(this.engine);
    for (const c of this.players.values()) c.link.campus(view);
  }

  /** Catches up with other servers. A server on its own is always up to date. */
  async fresh(): Promise<void> { /* Nothing to do */ }

  get campus(): Campus { return this.engine.content.campus; }

  /* ---------- Commands ---------- */

  async join(input: JoinInput): Promise<{ token: string; playerId: string }> {
    this.engine.tick(this.now());
    must(input.matchCode === this.engine.state.code, 'no_match', 'No open match uses that code');
    const player = this.engine.join(input);
    const token = newSecret();
    this.changed();
    try {
      await this.save();
      await this.repo.addPlayerSession(token, this.engine.state.id, player.id, false);
    } catch (error) {
      // Without a saved session this seat could never be used, so give it back.
      this.engine.removePlayer(player);
      this.changed();
      throw error;
    }
    return { token, playerId: player.id };
  }

  /** Gives a player a new phone: a fresh session that signs the old one out. */
  async relink(playerId: string): Promise<string> {
    const p = this.engine.player(playerId);
    const token = newSecret();
    await this.repo.addPlayerSession(token, this.engine.state.id, p.id, true);
    this.players.get(playerId)?.link.close('replaced');
    // Permissions belong to a phone, not to a person.
    recheck(p, { phone: true });
    this.changed();
    await this.repo.audit('relink', { player: p.name });
    return token;
  }

  async authenticate(token: string): Promise<string | null> {
    const session = await this.repo.playerSession(token);
    return session && session.matchId === this.engine.state.id && this.engine.state.players[session.playerId] ? session.playerId : null;
  }

  /** Runs a player's command once. A repeat with the same id gets the first answer again, so a retry is always safe. */
  async command(playerId: string, cid: string, command: PlayerCommand): Promise<Ack> {
    let memory = this.answered.get(playerId);
    if (!memory) this.answered.set(playerId, (memory = new Map()));
    const before = memory.get(cid);
    if (before) return before;
    const ack = this.answer(() => this.engine.command(playerId, command, this.now()));
    if (ack.ok && command.type === 'leave') this.dropConnection(playerId, 'removed');
    this.changed();
    // A position is never worth repeating, and must not push out answers that are.
    if (command.type === 'locate') return ack;
    memory.set(cid, ack);
    if (memory.size > REMEMBERED) memory.delete(memory.keys().next().value!);
    // Saves that wait for each other become one, so a rush of scans costs a few writes and not one each.
    if (ack.ok && PROGRESS.has(command.type)) await this.save().catch((error: unknown) => { console.error('Counted but not saved yet, will retry:', error instanceof Error ? error.message : error); this.scheduleSave(); });
    return ack;
  }

  protected answer(run: () => unknown): Ack {
    this.metrics.commands += 1;
    try {
      return { ok: true, data: run() };
    } catch (error) {
      this.metrics.rejected += 1;
      const { code, message } = describeError(error);
      return { ok: false, code, message };
    }
  }

  async host(command: HostCommand): Promise<unknown> {
    if (command.type === 'start') await this.refreshContent();
    const wasLobby = this.engine.state.status === 'lobby';
    const out = this.engine.host(command, this.now());
    if (command.type === 'kick') this.dropConnection(command.playerId, 'removed');
    this.changed();
    // The command has already taken effect on every phone. A database fault must not make a safety stop look as if it failed.
    try {
      if (wasLobby && this.engine.state.status !== 'lobby') await this.repo.saveContent(this.engine.state.id, this.engine.content);
      await this.save();
      await this.repo.audit(`match.${command.type}`, command.type === 'config' ? { config: this.engine.state.config } : command);
    } catch (error) {
      console.error('Host action applied but not saved yet, will retry:', error instanceof Error ? error.message : error);
      this.scheduleSave();
    }
    return out;
  }

  /** Makes a change that does not come from a phone's or the host's socket, and saves it before answering. */
  protected async mutate<T>(run: (engine: Engine) => T): Promise<T> {
    this.engine.tick(this.now());
    const out = run(this.engine);
    this.changed();
    await this.save();
    return out;
  }

  /** The picture is stored first, so that a phone never hears of one it cannot load. */
  async setPhoto(playerId: string, bytes: Buffer): Promise<void> {
    const { squadId } = this.engine.player(playerId);
    checkPhotographer(this.engine, playerId);
    const id = newId();
    await this.repo.addPhoto(id, this.engine.state.id, squadId, bytes);
    try {
      await this.mutate((e) => setPhoto(e, playerId, id));
    } catch (error) {
      await this.repo.dropPhotos(squadId, this.engine.state.squads[squadId]?.photo?.id ?? null);
      throw error;
    }
    await this.repo.dropPhotos(squadId, id);
  }
  async removePhoto(squadId: string, by: string): Promise<void> {
    await this.mutate((e) => clearPhoto(e, squadId, by));
    await this.repo.dropPhotos(squadId, null);
  }

  /** Pictures are stored on their own. The match only knows their number, so no update to a phone ever carries one. */
  async addEventPhoto(playerId: string, eventId: string, photoId: string, bytes: Buffer): Promise<number> {
    const p = this.engine.player(playerId);
    const { squadId } = p;
    if (!this.hasEntry(eventId, photoId)) {
      checkEntry(this.engine, p, eventId);
      await this.repo.addEventPhoto(photoId, this.engine.state.id, squadId, eventId, bytes);
    }
    try {
      return await this.mutate((e) => addPhoto(e, playerId, eventId, photoId));
    } catch (error) {
      if (!this.hasEntry(eventId, photoId)) await this.repo.deleteEventPhotos([photoId]);
      throw error;
    }
  }
  private hasEntry(eventId: string, photoId: string): boolean {
    return this.engine.state.specials?.find((x) => x.id === eventId)?.photos.some((x) => x.id === photoId) ?? false;
  }
  /** Deletes pictures for good. The entries and their scores stay. */
  async purgeEventPhotos(which: 'judged' | 'all'): Promise<number> {
    const waiting = new Set(which === 'all' ? [] : this.engine.state.specials?.flatMap((x) => x.photos.filter((p) => p.status === 'pending').map((p) => p.id)));
    const gone = (await this.repo.eventPhotoIds()).filter((id) => !waiting.has(id));
    if (gone.length) await this.repo.deleteEventPhotos(gone);
    return gone.length;
  }

  /** Opens the next lobby. */
  async newMatch(keepSquads: boolean, config: unknown): Promise<{ code: string }> {
    const old = this.engine.state;
    must(old.status === 'ended' || old.status === 'lobby', 'running', 'End the current match first');
    const rules = config === undefined ? old.config : GameConfigSchema.parse(config);
    old.status = 'ended';
    this.dirty = true;
    await this.save();
    const next = nextMatch(old, rules, keepSquads, await this.freshContent());
    this.results = null;
    await this.repo.createMatch(next.state);
    if (keepSquads) await this.repo.moveToMatch(old.id, next.state.id);
    this.engine = next;
    this.pending = [];
    if (keepSquads) this.sendCampus();
    else for (const id of this.players.keys()) this.dropConnection(id, 'new_match');
    await this.repo.purgeEventPhotos(24, next.state.id);
    await this.repo.audit('match.new', { keepSquads });
    this.changed();
    return { code: next.state.code };
  }

  /* ---------- Connections ---------- */

  connect(playerId: string, link: PlayerLink): void {
    // One phone per player: a second one takes over from the first.
    this.players.get(playerId)?.link.close('replaced');
    const connection: Connection = { link, sent: new Map() };
    this.players.set(playerId, connection);
    this.engine.tick(this.now());
    this.engine.setOnline(playerId, true, this.now());
    link.campus(campusView(this.engine));
    link.board(this.engine.board());
    link.people(people(this.engine), true);
    this.sendView(playerId, connection);
    this.changed();
  }
  disconnect(playerId: string, link: PlayerLink): void {
    if (this.players.get(playerId)?.link !== link) return;
    this.players.delete(playerId);
    this.engine.tick(this.now());
    this.engine.setOnline(playerId, false, this.now());
    this.changed();
  }
  protected dropConnection(playerId: string, reason: 'removed' | 'new_match' | 'replaced'): void {
    const c = this.players.get(playerId);
    this.players.delete(playerId);
    c?.link.close(reason);
  }
  connectHost(link: HostLink): () => void {
    this.hosts.add(link);
    this.engine.tick(this.now());
    link.view(hostView(this.engine));
    return () => this.hosts.delete(link);
  }
  get connected(): number { return this.players.size; }

  /* ---------- Updates ---------- */

  tick(): void {
    this.engine.tick(this.now());
    if (this.engine.playing || this.engine.state.status === 'deploy') this.changed(false);
    else this.flushEvents();
  }

  protected changed(save = true): void {
    this.flushEvents();
    if (save || this.pending.length) this.scheduleSave();
    this.pushSoon();
  }
  protected pushSoon(): void {
    this.pushTimer ??= setTimeout(() => { this.pushTimer = null; this.push(); }, PUSH_DELAY_MS);
  }

  protected flushEvents(): void {
    const events = this.engine.drain();
    if (events.length === 0) return;
    for (const e of events) {
      const notice: Notice = { id: ++this.noticeId, at: e.at, text: e.text, tone: e.tone, kind: e.type };
      // "You are back in play" means nothing in the host's log without a name.
      const text = this.hostText(e);
      this.pending.push({ ...e, text });
      this.notify(e.to, notice, text);
    }
  }

  protected hostText(e: GameEvent): string {
    const { players, squads } = this.engine.state;
    const about = 'playerId' in e.to ? players[e.to.playerId]?.name : 'squadId' in e.to ? squads[e.to.squadId]?.name : undefined;
    return about ? `[${about}] ${e.text}` : e.text;
  }
  protected notify(to: GameEvent['to'], notice: Notice, hostText: string): void {
    for (const h of this.hosts) h.notice({ ...notice, text: hostText });
    if ('host' in to) return;
    for (const [id, c] of this.players) {
      const p = this.engine.state.players[id];
      if ('all' in to || ('playerId' in to ? to.playerId === id : p?.squadId === to.squadId)) c.link.notice(notice);
    }
  }

  protected push(): void {
    const began = performance.now();
    for (const [id, c] of this.players) this.sendView(id, c);
    if (this.hosts.size) {
      const view = hostView(this.engine);
      for (const h of this.hosts) h.view(view);
    }
    this.pushBoard();
    this.pushPeople();
    const took = performance.now() - began;
    this.metrics.pushes += 1;
    this.metrics.pushMsTotal += took;
    this.metrics.pushMsMax = Math.max(this.metrics.pushMsMax, took);
  }

  /** Sends only the sections that changed, which keeps mobile data use low. The clock alone is not a change. */
  protected sendView(playerId: string, c: Connection): void {
    const view = playerView(this.engine, playerId);
    if (!view) return;
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(view)) {
      const text = key === 'clock' ? `${view.clock.paused}|${view.clock.emergency}|${view.clock.pauseMessage}` : JSON.stringify(value);
      if (c.sent.get(key) === text) continue;
      c.sent.set(key, text);
      patch[key] = value;
    }
    if (Object.keys(patch).length === 0) return;
    // Every update carries the time, which keeps countdowns true.
    patch.clock = view.clock;
    c.link.view(patch as Partial<PlayerView>);
  }

  /** With a hundred players, sending every step to every phone at once would eat their data plans. */
  protected get mapEveryMs(): number { return this.engine.state.config.mapEverySec * 1000; }

  protected pushBoard(): void {
    const wait = this.lastBoardAt + (this.mapEveryMs > 3_000 ? this.mapEveryMs : BOARD_EVERY_MS) - this.now();
    if (wait > 0) {
      this.boardTimer ??= setTimeout(() => { this.boardTimer = null; this.pushBoard(); }, wait);
      return;
    }
    const rows = this.engine.board();
    const text = JSON.stringify(rows);
    if (text === this.lastBoard) return;
    this.lastBoard = text;
    this.lastBoardAt = this.now();
    for (const c of this.players.values()) c.link.board(rows);
  }

  protected pushPeople(): void {
    // A place that somebody has withdrawn, or that has grown too old, leaves the other phones now. Moves can wait.
    const withdrawn = [...this.shown].some((id) => !this.engine.state.players[id]?.spot);
    const wait = withdrawn ? 0 : this.lastPeopleAt + this.mapEveryMs - this.now();
    if (wait > 0) {
      this.peopleTimer ??= setTimeout(() => { this.peopleTimer = null; this.pushPeople(); }, wait);
      return;
    }
    const now = people(this.engine);
    this.shown = new Set(now.filter((row) => row.spot).map((row) => row.id));
    const changed: PersonPatch[] = [];
    for (const row of now) {
      const sent = this.sentPeople.get(row.id) ?? new Map<string, string>();
      this.sentPeople.set(row.id, sent);
      const patch: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(row)) {
        const text = JSON.stringify(value);
        if (sent.get(key) === text) continue;
        sent.set(key, text);
        patch[key] = value;
      }
      if (Object.keys(patch).length) changed.push({ ...patch, id: row.id });
    }
    const here = new Set(now.map((row) => row.id));
    for (const id of this.sentPeople.keys()) {
      if (here.has(id)) continue;
      this.sentPeople.delete(id);
      changed.push({ id, gone: true });
    }
    if (changed.length === 0) return;
    this.lastPeopleAt = this.now();
    for (const c of this.players.values()) c.link.people(changed, false);
  }

  /* ---------- Saving ---------- */

  protected scheduleSave(): void {
    this.dirty = true;
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      this.save().catch((error: unknown) => {
        console.error('Could not save the match, will retry:', error instanceof Error ? error.message : error);
        this.scheduleSave();
      });
    }, SAVE_DELAY_MS);
  }

  /** Saves run one after another, so an older snapshot can never land on top of a newer one. */
  save(): Promise<void> {
    const run = async () => {
      if (!this.dirty) return;
      this.dirty = false;
      this.flushEvents();
      const events = this.pending;
      this.pending = [];
      const { state } = this.engine;
      if (state.status === 'ended' && state.timeline) this.results ??= this.engine.results(new Date(this.now()));
      const began = performance.now();
      try {
        await this.repo.saveMatch(state.id, state.status, JSON.stringify(state), events, this.results, this.now());
        this.metrics.saves += 1;
        this.metrics.saveMsMax = Math.max(this.metrics.saveMsMax, performance.now() - began);
      } catch (error) {
        this.metrics.saveErrors += 1;
        this.pending = [...events, ...this.pending];
        this.dirty = true;
        throw error;
      }
    };
    const next = this.saving.then(run, run);
    this.saving = next.catch(() => undefined);
    return next;
  }
}
