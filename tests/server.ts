import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { Ack, HostCommand, JoinInput, PlayerCommand, PlayerView } from '../src/shared/protocol.ts';
import { buildApp } from '../src/server/app.ts';
import { migrate, openDb } from '../src/server/db/db.ts';
import type { Db } from '../src/server/db/db.ts';
import { Repo } from '../src/server/db/repo.ts';
import { readEnv } from '../src/server/env.ts';
import { MatchService } from '../src/server/match-service.ts';
import { SharedMatchService } from '../src/server/shared-match-service.ts';

export const PASSWORD = 'correct horse battery';
const MIGRATIONS = fileURLToPath(new URL('../src/server/db/migrations', import.meta.url));

/** TEST_SHARED=1 runs the tests against the service used where several servers share a match. */
export const SHARED = process.env.TEST_SHARED === '1';

/** With TEST_DATABASE_URL set, the same tests run against a real PostgreSQL server. It must be a throwaway database. */
export async function freshDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  const db = await openDb(url, null);
  if (url) await db.query('DROP SCHEMA IF EXISTS shadows CASCADE');
  await migrate(db, MIGRATIONS);
  return db;
}

export interface TestServer { app: FastifyInstance; service: MatchService; repo: Repo; url: string; stop(): Promise<void> }

export async function startServer(db: Db, now?: () => number, { shared = SHARED, rotateMs }: { shared?: boolean; rotateMs?: number } = {}): Promise<TestServer> {
  const repo = new Repo(db);
  const service = shared ? new SharedMatchService(repo, now) : new MatchService(repo, now);
  await service.start();
  const app = await buildApp(service, { ...readEnv({ HOST_PASSWORD: PASSWORD }), rotateMs }, '');
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  return { app, service, repo, url, stop: async () => { await app.close(); await service.stop(); } };
}

export class HostClient {
  cookie = '';
  readonly url: string;
  constructor(url: string) { this.url = url; }
  async call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const response = await fetch(this.url + path, {
      method,
      headers: { 'x-office-shadows': '1', cookie: this.cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = response.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    return { status: response.status, body: (await response.json()) as T };
  }
  async login(): Promise<this> { await this.call('POST', '/api/host/login', { password: PASSWORD }); return this; }
  async command(command: HostCommand): Promise<{ status: number; body: Record<string, unknown> }> { return this.call('POST', '/api/host/command', command); }
}

export async function joinMatch(url: string, input: JoinInput): Promise<{ status: number; body: { token: string; playerId: string; code?: string } }> {
  const response = await fetch(`${url}/api/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  return { status: response.status, body: (await response.json()) as { token: string; playerId: string } };
}

/** What a phone does: hold a socket, merge view patches, send commands. */
export class Phone {
  view = {} as PlayerView;
  closed = '';
  notices: string[] = [];
  rotations = 0;
  readonly socket: Socket;
  readonly url: string;
  constructor(url: string, token: string) {
    this.url = url;
    this.socket = io(url, { auth: { token }, transports: ['websocket'], forceNew: true });
    this.socket.on('view', (patch: Partial<PlayerView>) => { Object.assign(this.view, patch); });
    this.socket.on('notice', (n: { text: string }) => this.notices.push(n.text));
    this.socket.on('rotate', () => { this.rotations += 1; this.socket.disconnect().connect(); });
    this.socket.on('closed', (reason: string) => { this.closed = reason; });
  }
  async ready(): Promise<this> {
    await until(() => Boolean(this.view.me));
    return this;
  }
  send<T = { note: string }>(command: PlayerCommand, cid = randomUUID() as string): Promise<Ack<T>> {
    return this.socket.timeout(5_000).emitWithAck('command', { cid, command }) as Promise<Ack<T>>;
  }
}

export async function until(test: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${test.toString()}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
