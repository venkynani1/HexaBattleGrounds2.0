import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { defaultConfig, GameConfigSchema } from '../shared/config.ts';
import type { Ack, HostCommand, JoinInput, Notice, PlayerCommand } from '../shared/protocol.ts';
import type { Queryable } from './db/db.ts';
import { hashToken } from './db/repo.ts';
import { createMatch, Engine } from './engine/engine.ts';
import { people } from './engine/radar.ts';
import { newSecret } from './engine/ids.ts';
import { recheck } from './engine/readiness.ts';
import { must } from './engine/state.ts';
import type { GameEvent, MatchContent, MatchState } from './engine/state.ts';
import { campusView, hostView } from './engine/view.ts';
import { AUTO_RESUME_MS, MatchService, nextMatch } from './match-service.ts';
import type { Connection, HostLink, PlayerLink } from './match-service.ts';

const pack = promisify(gzip);
const unpack = promisify(gunzip);

/** How often a server with phones on it looks for changes made by the others. */
const POLL_MS = 400;
const TICK_MS = 1_000;
const ALIVE_EVERY_MS = 5_000;
/** A server that has not reported for this long has stopped, and took its connections with it. */
const DEAD_AFTER_MS = 20_000;
/** With no server running for longer than this, the match clock is held back. */
const GAP_MS = 10_000;
/** Time for a phone to reconnect before its squad sees it go offline. */
const GRACE_MS = 4_000;
/** Positions wait this long to be saved together. A hundred walkers would otherwise rewrite the match many times a second. */
const MOVES_EVERY_MS = 2_500;
const REMEMBERED = 8;
const RECENT = 200;

interface Snapshot {
  state: MatchState;
  /** Player id to the last few command ids and their answers. */
  acks: Record<string, [string, Ack][]>;
  /** Player id to the connection that currently speaks for that player. */
  links: Record<string, string>;
  /** Server id to when it last reported. */
  alive: Record<string, number>;
  recent: { to: GameEvent['to']; notice: Notice; hostText: string }[];
  noticeId: number;
}
interface LiveRow { version: string; content_version: number; saved_ms: number; now_ms: number }
type Extra = (q: Queryable) => Promise<unknown>;
interface Job { run(wall: number, extra: Extra[]): unknown; resolve(value: unknown): void; reject(error: unknown): void }
interface Local extends Connection { id: string; matchId: string; contentVersion: number }

/**
 * Runs the match when several servers share the work and any of them can vanish at any moment, as on Vercel.
 *
 * The rules are the same Engine. The difference is where the truth lives: in one database row. To change anything, a
 * server locks that row, catches up if another server was ahead of it, applies its waiting commands and saves, all in
 * one transaction. Nothing is confirmed to a phone before it is saved.
 */
export class SharedMatchService extends MatchService {
  private readonly id = randomBytes(6).toString('base64url');
  private readonly ownClock: boolean;
  private offset = 0;
  private version = -1n;
  private contentVersion = -1;
  private savedMs = 0;
  private json = '';
  private snap!: Snapshot;
  private delivered = 0;
  private queue: Job[] = [];
  private turn: Promise<unknown> = Promise.resolve();
  private poll: NodeJS.Timeout | null = null;
  private polling = false;
  private lastPush = 0;
  private linkCount = 0;
  private leaving = new Map<string, NodeJS.Timeout>();
  private moves = new Map<string, PlayerCommand>();
  private moveTimer: NodeJS.Timeout | null = null;

  constructor(...args: ConstructorParameters<typeof MatchService>) {
    super(...args);
    this.ownClock = args[1] !== undefined;
  }

  override async start(): Promise<void> {
    const content = await this.freshContent();
    await this.repo.db.transaction(async (q) => {
      // Two servers starting on an empty database must not both open a match.
      await q.query('LOCK TABLE shadows.live IN EXCLUSIVE MODE');
      if ((await q.query('SELECT 1 FROM shadows.live', [])).length) return;
      const [open] = await q.query<{ state: MatchState; content: MatchContent | null; saved_at: string | Date }>("SELECT state, content, saved_at FROM shadows.matches WHERE status <> 'ended'", []);
      const state = open?.state ?? createMatch(defaultConfig());
      for (const p of Object.values(state.players)) { p.online = false; p.offlineSince ??= 0; }
      if (!open) await this.repo.createMatch(state, q);
      const first: Snapshot = { state, acks: {}, links: {}, alive: {}, recent: [], noticeId: 0 };
      await q.query('INSERT INTO shadows.live (match_id, version, data, content_version, content, saved_ms) VALUES ($1, 1, $2, 1, $3, $4)',
        [state.id, await pack(JSON.stringify(first)), JSON.stringify(open?.content ?? content), open ? new Date(open.saved_at).getTime() : this.now()]);
    });
    await this.apply(() => undefined);
  }

  override async stop(): Promise<void> {
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    for (const timer of this.leaving.values()) clearTimeout(timer);
    if (this.moveTimer) clearTimeout(this.moveTimer);
    const mine = `${this.id}/`;
    await this.apply(() => {
      for (const [playerId, link] of Object.entries(this.snap.links)) if (link.startsWith(mine)) this.unlink(playerId);
      delete this.snap.alive[this.id];
    });
    for (const t of [this.pushTimer, this.boardTimer, this.peopleTimer]) if (t) clearTimeout(t);
  }

  /* ---------- The shared row ---------- */

  /** Loading and saving take turns, because both replace what this server holds. */
  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const next = this.turn.then(run, run);
    this.turn = next.catch(() => undefined);
    return next;
  }

  /** Runs a change on the latest state and resolves once it is saved. Changes that arrive together are saved together. */
  private apply<T>(run: (wall: number, extra: Extra[]) => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ run, resolve: resolve as (v: unknown) => void, reject });
      void this.exclusive(async () => {
        const jobs = this.queue.splice(0);
        if (jobs.length) await this.commit(jobs);
      });
    });
  }

  private wall(row: LiveRow): number {
    if (!this.ownClock) this.offset = row.now_ms - Date.now();
    // Never behind the last save, so that match time cannot run backwards between two servers.
    return Math.max(this.clockNow(), row.saved_ms);
  }
  private clockNow(): number { return this.now() + this.offset; }

  private async load(q: Queryable, row: LiveRow): Promise<void> {
    if (BigInt(row.version) === this.version) return;
    const [saved] = await q.query<{ data: Uint8Array; content: MatchContent | null }>(
      'SELECT data, CASE WHEN content_version <> $1 THEN content END AS content FROM shadows.live', [this.contentVersion],
    );
    this.metrics.readBytes += saved!.data.byteLength;
    const text = (await unpack(saved!.data)).toString();
    const snap = JSON.parse(text) as Snapshot;
    this.engine = new Engine(snap.state, saved!.content ?? this.engine.content);
    this.snap = snap;
    this.json = text;
    this.version = BigInt(row.version);
    this.contentVersion = row.content_version;
  }

  private async commit(jobs: Job[]): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      let locked = false;
      const done: (() => void)[] = [];
      try {
        await this.repo.db.transaction(async (q) => {
          // A server frozen by its host in the middle of this must not hold up the others.
          await q.query("SET LOCAL idle_in_transaction_session_timeout = '5s'; SET LOCAL lock_timeout = '5s'");
          const [row] = await q.query<LiveRow>('SELECT version, content_version, saved_ms, extract(epoch FROM clock_timestamp())::float8 * 1000 AS now_ms FROM shadows.live FOR UPDATE', []);
          locked = true;
          await this.load(q, row!);
          await this.change(q, row!, jobs, done);
        });
      } catch (error) {
        // What is in memory may be ahead of what was saved, so it is thrown away and read again.
        this.version = -1n;
        this.contentVersion = -1;
        this.metrics.saveErrors += 1;
        // A connection that died while this server was asleep fails before anything happened. Only that is safe to repeat.
        if (!locked && attempt < 3) continue;
        for (const job of jobs) job.reject(error);
        return;
      }
      for (const f of done) f();
      this.publish();
      return;
    }
  }

  private async change(q: Queryable, row: LiveRow, jobs: Job[], done: (() => void)[]): Promise<void> {
    const began = performance.now();
    const wall = this.wall(row);
    const extra: Extra[] = [];
    const events: (GameEvent & { matchId: string })[] = [];
    const before = { id: this.engine.state.id, status: this.engine.state.status, content: this.engine.content };
    const collect = () => {
      for (const e of this.engine.drain()) {
        const hostText = this.hostText(e);
        events.push({ ...e, text: hostText, matchId: this.engine.state.id });
        this.snap.recent.push({ to: e.to, hostText, notice: { id: ++this.snap.noticeId, at: e.at, text: e.text, tone: e.tone, kind: e.type } });
      }
      this.snap.recent = this.snap.recent.slice(-RECENT);
    };

    if (wall - row.saved_ms > GAP_MS) this.engine.makeUpFor(row.saved_ms, wall, AUTO_RESUME_MS);
    this.engine.tick(wall);
    this.sweep(wall);
    collect();
    for (const job of jobs) {
      try {
        const value = job.run(wall, extra);
        done.push(() => job.resolve(value));
      } catch (error) {
        done.push(() => job.reject(error));
      }
      collect();
    }

    const { state, content } = this.engine;
    this.snap.state = state;
    for (const run of extra) await run(q);
    if (state.id === before.id && state.status !== before.status) {
      if (before.status === 'lobby') await this.repo.saveContent(state.id, content, q);
      await this.repo.writeMatch(q, state.id, state.status, JSON.stringify(state), state.status === 'ended' && state.timeline ? this.engine.results(new Date(wall)) : null, wall);
    }
    await this.repo.addEvents(q, events);
    const contentChanged = content !== before.content;
    const text = JSON.stringify(this.snap);
    if (text === this.json && !contentChanged) {
      await q.query('UPDATE shadows.live SET saved_ms = $1', [wall]);
    } else {
      const packed = await pack(text, { level: 1 });
      this.metrics.writtenBytes += packed.byteLength;
      const params: unknown[] = [wall, state.id, packed];
      if (contentChanged) params.push(JSON.stringify(content));
      await q.query(`UPDATE shadows.live SET saved_ms = $1, match_id = $2, data = $3, version = version + 1${contentChanged ? ', content = $4, content_version = content_version + 1' : ''}`, params);
      this.version += 1n;
      if (contentChanged) this.contentVersion += 1;
      this.json = text;
    }
    this.savedMs = wall;
    this.metrics.saves += 1;
    this.metrics.saveMsMax = Math.max(this.metrics.saveMsMax, performance.now() - began);
  }

  /** Reports this server as running, and takes players offline whose server has stopped without saying so. */
  private sweep(wall: number): void {
    const { alive, links } = this.snap;
    if (this.linkCount > 0 && wall - (alive[this.id] ?? 0) >= ALIVE_EVERY_MS) alive[this.id] = wall;
    for (const [id, at] of Object.entries(alive)) if (wall - at > DEAD_AFTER_MS) delete alive[id];
    for (const [playerId, link] of Object.entries(links)) if (!alive[link.split('/')[0]!]) this.unlink(playerId);
  }
  private unlink(playerId: string): void {
    delete this.snap.links[playerId];
    this.engine.setOnline(playerId, false, this.clockNow());
  }

  /** Tells the phones on this server what changed, whichever server changed it. */
  private publish(): void {
    const { recent, links, noticeId } = this.snap;
    for (const r of recent) if (r.notice.id > this.delivered) this.notify(r.to, r.notice, r.hostText);
    this.delivered = noticeId;
    const { state } = this.engine;
    for (const [playerId, connection] of this.players) {
      const c = connection as Local;
      if (!c.matchId) continue;
      if (!state.players[playerId]) { this.dropConnection(playerId, c.matchId === state.id ? 'removed' : 'new_match'); continue; }
      if (links[playerId] && links[playerId] !== c.id) { this.dropConnection(playerId, 'replaced'); continue; }
      c.matchId = state.id;
      if (c.contentVersion !== this.contentVersion) { c.contentVersion = this.contentVersion; c.link.campus(campusView(this.engine)); }
    }
    this.pushSoon();
  }
  protected override push(): void {
    this.lastPush = Date.now();
    this.engine.clock = this.engine.clockAt(Math.max(this.clockNow(), this.savedMs));
    super.push();
  }

  override fresh(): Promise<void> {
    return this.exclusive(async () => {
      const look = () => this.repo.db.query<LiveRow>('SELECT version, content_version, saved_ms, extract(epoch FROM clock_timestamp())::float8 * 1000 AS now_ms FROM shadows.live', []);
      const [row] = await look().catch(look);
      const wall = this.wall(row!);
      this.savedMs = row!.saved_ms;
      const news = BigInt(row!.version) !== this.version;
      await this.load(this.repo.db, row!);
      this.engine.clock = this.engine.clockAt(wall);
      if (this.linkCount === 0) this.delivered = this.snap.noticeId;
      else if (news) this.publish();
    });
  }

  /** Only runs while someone is connected. A server nobody uses should be allowed to stop. */
  private count(change: 1 | -1): void {
    this.linkCount += change;
    if (this.linkCount > 0) this.poll ??= setInterval(() => void this.beat(), POLL_MS);
    else if (this.poll) { clearInterval(this.poll); this.poll = null; }
  }
  private async beat(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.fresh();
      const { timeline, status, pausedWall } = this.engine.state;
      const running = timeline !== null && status !== 'ended' && pausedWall === null;
      const wall = this.clockNow();
      // Whichever server gets there first moves the match on. The others see that it was just saved.
      if ((running && wall - this.savedMs >= TICK_MS) || wall - (this.snap.alive[this.id] ?? 0) >= ALIVE_EVERY_MS) await this.apply(() => undefined);
      if (running && Date.now() - this.lastPush >= TICK_MS) this.pushSoon();
    } catch (error) {
      console.error('Could not reach the shared match, will retry:', error instanceof Error ? error.message : error);
    } finally {
      this.polling = false;
    }
  }

  /* ---------- Commands ---------- */

  override async refreshContent(): Promise<void> {
    const content = await this.freshContent();
    await this.apply(() => { if (this.engine.state.status === 'lobby') this.engine.setContent(content); });
  }

  override async join(input: JoinInput): Promise<{ token: string; playerId: string }> {
    const token = newSecret();
    const playerId = await this.apply((_wall, extra) => {
      const { state } = this.engine;
      must(input.matchCode === state.code, 'no_match', 'No open match uses that code');
      const player = this.engine.join(input);
      extra.push((q) => q.query('INSERT INTO shadows.player_sessions (token_hash, match_id, player_id) VALUES ($1, $2, $3)', [hashToken(token), state.id, player.id]));
      return player.id;
    });
    return { token, playerId };
  }

  override async relink(playerId: string): Promise<string> {
    const token = newSecret();
    const name = await this.apply((_wall, extra) => {
      const p = this.engine.player(playerId);
      recheck(p, { phone: true });
      this.moves.delete(playerId);
      const matchId = this.engine.state.id;
      extra.push(async (q) => {
        await q.query('DELETE FROM shadows.player_sessions WHERE match_id = $1 AND player_id = $2', [matchId, playerId]);
        await q.query('INSERT INTO shadows.player_sessions (token_hash, match_id, player_id) VALUES ($1, $2, $3)', [hashToken(token), matchId, playerId]);
      });
      // No connection has this name, so whichever server holds the old phone lets it go.
      this.unlink(playerId);
      this.snap.links[playerId] = `${this.id}/moved`;
      this.snap.alive[this.id] ??= this.clockNow();
      return p.name;
    });
    await this.repo.audit('relink', { player: name });
    return token;
  }

  override async authenticate(token: string): Promise<string | null> {
    await this.fresh();
    return super.authenticate(token);
  }

  override async command(playerId: string, cid: string, command: PlayerCommand): Promise<Ack> {
    if (command.type === 'badge') return this.answer(() => this.engine.liveBadge(this.engine.player(playerId)));
    if (command.type === 'locate' && command.position) {
      this.moves.set(playerId, command);
      this.moveTimer ??= setTimeout(() => { this.moveTimer = null; this.saveMoves(); }, Math.max(MOVES_EVERY_MS, this.mapEveryMs));
      return { ok: true, data: {} };
    }
    return this.apply((wall) => {
      const before = this.snap.acks[playerId]?.find(([id]) => id === cid);
      if (before) return before[1];
      const ack = this.answer(() => this.engine.command(playerId, command, wall));
      if (command.type === 'locate') { if (!command.on) this.moves.delete(playerId); return ack; }
      this.snap.acks[playerId] = [...(this.snap.acks[playerId] ?? []), [cid, ack] as [string, Ack]].slice(-REMEMBERED);
      return ack;
    });
  }

  private saveMoves(): void {
    const moves = [...this.moves];
    this.moves.clear();
    if (moves.length === 0) return;
    // One that fails is not worth repeating: the phone soon sends a newer one.
    this.apply((wall) => { for (const [id, move] of moves) if (this.engine.state.players[id]) this.answer(() => this.engine.command(id, move, wall)); }).catch(() => undefined);
  }

  override async host(command: HostCommand): Promise<unknown> {
    if (command.type === 'start') await this.refreshContent();
    const [out, config] = await this.apply((wall) => [this.engine.host(command, wall), this.engine.state.config] as const);
    await this.repo.audit(`match.${command.type}`, command.type === 'config' ? { config } : command);
    return out;
  }

  protected override mutate<T>(run: (engine: Engine) => T): Promise<T> {
    return this.apply((wall) => { this.engine.tick(wall); return run(this.engine); });
  }

  override async newMatch(keepSquads: boolean, config: unknown): Promise<{ code: string }> {
    const content = await this.freshContent();
    const rules = config === undefined ? undefined : GameConfigSchema.parse(config);
    const code = await this.apply((wall, extra) => {
      const old = this.engine.state;
      must(old.status === 'ended' || old.status === 'lobby', 'running', 'End the current match first');
      const results = old.status === 'ended' && old.timeline ? this.engine.results(new Date(wall)) : null;
      old.status = 'ended';
      const next = nextMatch(old, rules ?? old.config, keepSquads, content);
      extra.push(async (q) => {
        await this.repo.writeMatch(q, old.id, 'ended', JSON.stringify(old), results, wall);
        await q.query('DELETE FROM shadows.event_photos', []);
        await this.repo.createMatch(next.state, q);
        if (keepSquads) await this.repo.moveToMatch(old.id, next.state.id, q);
      });
      this.engine = next;
      this.snap.acks = {};
      if (!keepSquads) this.snap.links = {};
      return next.state.code;
    });
    await this.repo.audit('match.new', { keepSquads });
    return { code };
  }

  /* ---------- Connections ---------- */

  override connect(playerId: string, link: PlayerLink): void {
    this.players.get(playerId)?.link.close('replaced');
    const connection: Local = { link, sent: new Map(), id: `${this.id}/${randomBytes(6).toString('base64url')}`, matchId: '', contentVersion: -1 };
    this.players.set(playerId, connection);
    clearTimeout(this.leaving.get(playerId));
    this.leaving.delete(playerId);
    this.count(1);
    this.apply((wall) => {
      // The phone may have gone, or moved again, while this waited its turn.
      if (this.players.get(playerId) !== connection || !this.engine.state.players[playerId]) return;
      this.snap.alive[this.id] ??= wall;
      this.snap.links[playerId] = connection.id;
      this.engine.setOnline(playerId, true, wall);
    }).then(() => {
      if (this.players.get(playerId) !== connection) return;
      connection.matchId = this.engine.state.id;
      link.board(this.engine.board());
      link.people(people(this.engine), true);
      this.publish();
    }, (error: unknown) => {
      console.error('Could not connect a player:', error instanceof Error ? error.message : error);
      // The phone tries again by itself after a lost connection.
      if (this.players.get(playerId) === connection) link.retry();
    });
  }

  override disconnect(playerId: string, link: PlayerLink): void {
    this.count(-1);
    const connection = this.players.get(playerId) as Local | undefined;
    if (connection?.link !== link) return;
    this.players.delete(playerId);
    this.leaving.set(playerId, setTimeout(() => {
      this.leaving.delete(playerId);
      this.apply(() => { if (this.snap.links[playerId] === connection.id) this.unlink(playerId); }).catch(() => undefined);
    }, GRACE_MS));
  }

  override connectHost(link: HostLink): () => void {
    this.hosts.add(link);
    this.count(1);
    link.view(hostView(this.engine));
    return () => { this.count(-1); this.hosts.delete(link); };
  }
}
