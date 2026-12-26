import { defaultConfig, GameConfigSchema } from '../src/shared/config.ts';
import type { GameConfigInput } from '../src/shared/config.ts';
import { ROLES } from '../src/shared/constants.ts';
import type { Role } from '../src/shared/constants.ts';
import type { FireResult, HostCommand, PlayerCommand, PlayerView } from '../src/shared/protocol.ts';
import { sampleCampus } from '../src/shared/sample-campus.ts';
import { createMatch, Engine } from '../src/server/engine/engine.ts';
import { GameError } from '../src/server/engine/state.ts';
import type { GameEvent } from '../src/server/engine/state.ts';
import { playerView } from '../src/server/engine/view.ts';

export const MIN = 60_000;

/** A small repeatable generator, so that a failing test fails the same way twice. */
export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export type Note = { note: string; correct?: boolean };

export class World {
  now = 1_800_000_000_000;
  engine: Engine;
  /** Classic rules with the camera shooter, unless a test asks for the live location game with `hunt: true`. */
  constructor(config: GameConfigInput = {}, seed = 7) {
    const campus = sampleCampus();
    this.engine = new Engine(createMatch(GameConfigSchema.parse({ ...defaultConfig(), hunt: false, shooter: true, ...config })), {
      campus,
      stationCodes: Object.fromEntries(campus.checkpoints.map((c, i) => [c.id, `STATN${String(i + 2).padStart(3, '2')}`])),
      badgeTags: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`TAG${String(i + 1).padStart(5, '2')}`, i + 1])),
    }, seeded(seed));
  }

  /** Adds a squad and returns its players by role. */
  squad(name: string, roles: readonly Role[] = ROLES): Record<Role, string> & { id: string; code: string } {
    const out: Record<string, string> = {};
    for (const role of roles) {
      const p = this.engine.join({
        matchCode: this.engine.state.code, name: `${name} ${role}`, role,
        squad: out.code ? { mode: 'join', code: out.code } : { mode: 'create', name },
      });
      this.engine.setOnline(p.id, true, this.now);
      out[role] = p.id;
      out.id = p.squadId;
      out.code = this.engine.state.squads[p.squadId]!.code;
    }
    return out as Record<Role, string> & { id: string; code: string };
  }

  do<T = Note>(playerId: string, command: PlayerCommand): T { return this.engine.command(playerId, command, this.now) as T; }
  host(command: HostCommand): Note { return this.engine.host(command, this.now) as Note; }
  pass(ms: number): void { this.now += ms; this.engine.tick(this.now); }
  /** Moves to a moment on the match clock, in steps, as the real server would. */
  goTo(clock: number): void {
    while (this.engine.clock < clock && this.engine.state.status !== 'ended') this.pass(Math.min(5_000, clock - this.engine.clock));
  }
  view(playerId: string): PlayerView { return playerView(this.engine, playerId)!; }
  code(stationId: string): string { return `OSC1:${this.engine.content.stationCodes[stationId]}`; }
  scan(playerId: string, stationId: string): Note { return this.do(playerId, { type: 'scan', code: this.code(stationId) }); }
  /** Does what every player does on their own phone before a full match: check the camera, share location if asked, press ready. */
  readyUp(): void {
    for (const p of Object.values(this.engine.state.players)) {
      this.do(p.id, { type: 'check', camera: 'ok' });
      if (this.engine.mustShare(p)) this.do(p.id, { type: 'locate', on: true });
      this.do(p.id, { type: 'ready', ready: true });
    }
  }
  /** The server stops and starts again: all that is left is what was saved. */
  restart(): void { this.engine = new Engine(JSON.parse(JSON.stringify(this.engine.state)), this.engine.content, seeded(99)); this.engine.tick(this.now); }
  /** Everything said to one player, or to the Game Master, since the last time anyone asked. */
  heard(who: { player?: string; host?: boolean }): string[] {
    this.said.push(...this.engine.drain());
    const p = who.player ? this.engine.player(who.player) : undefined;
    return this.said.filter(({ to }) => 'all' in to || (who.host && 'host' in to) || (p && (('playerId' in to && to.playerId === p.id) || ('squadId' in to && to.squadId === p.squadId)))).map((x) => x.text);
  }
  private said: GameEvent[] = [];
  solve(playerId: string, missionId: string): Note {
    const m = this.engine.squad(this.engine.player(playerId).squadId).missions[missionId]!;
    return this.do(playerId, { type: 'mission.submit', missionId, answer: m.puzzle!.answers[0]! });
  }
  /** Enters something that is certainly wrong. */
  miss(playerId: string, missionId: string): Note {
    const { board, answers } = this.engine.squad(this.engine.player(playerId).squadId).missions[missionId]!.puzzle!;
    const answer = board?.kind === 'breaker' ? ['1', '2'].map((d) => d.repeat(board.slots)).find((x) => x !== answers[0])! : 'surely not';
    return this.do(playerId, { type: 'mission.submit', missionId, answer });
  }
  everyone(squad: Record<Role, string>, stationId: string): void { for (const r of ROLES) this.scan(squad[r], stationId); }
  startLive(): void { this.readyUp(); this.host({ type: 'start' }); this.goTo(this.engine.state.timeline!.liveAt); }
  badge(playerId: string): string { return this.do<{ token: string }>(playerId, { type: 'badge' }).token; }
  shoot(gunner: string, target: string): FireResult { return this.do<FireResult>(gunner, { type: 'fire', badge: this.badge(target) }); }
}

export function errorCode(run: () => unknown): string {
  try { run(); } catch (e) {
    if (e instanceof GameError) return e.code;
    throw e;
  }
  return 'no error';
}
