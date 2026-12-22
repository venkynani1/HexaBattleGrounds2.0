import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { CampusSchema } from '../shared/campus.ts';
import { practiceConfig, defaultConfig } from '../shared/config.ts';
import { HostCommandSchema, JoinSchema } from '../shared/protocol.ts';
import { sampleCampus } from '../shared/sample-campus.ts';
import { newSecret, STATION_PREFIX, TAG_PREFIX } from './engine/ids.ts';
import { GameError, must } from './engine/state.ts';
import type { Env } from './env.ts';
import type { MatchService } from './match-service.ts';
import { attachSockets } from './sockets.ts';

export const HOST_COOKIE = 'os_host';
const HOST_SESSION_HOURS = 16;
const PLAN_LIMIT = 4 * 1024 * 1024;

const digest = (text: string) => createHash('sha256').update(text).digest();
export const samePassword = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));

/** Trusts the bytes, not the label: only real PNG, JPEG and WebP files are stored and served. */
export function imageType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/** Turns any failure into something safe and readable. Unexpected errors are logged, never shown. */
export function describeError(error: unknown): { status: number; code: string; message: string } {
  if (error instanceof GameError) return { status: 409, code: error.code, message: error.message };
  if (error instanceof ZodError) return { status: 400, code: 'invalid', message: error.issues[0]?.message ?? 'Check what you entered' };
  const status = (error as { statusCode?: number }).statusCode;
  if (status && status >= 400 && status < 500) return { status, code: 'request', message: status === 429 ? 'Too many attempts. Wait a minute' : 'The request was not accepted' };
  console.error('Unexpected error:', error);
  return { status: 500, code: 'server', message: 'Something went wrong on the server. Try again' };
}

export async function buildApp(service: MatchService, env: Env, webRoot: string): Promise<FastifyInstance> {
  const app = Fastify({ trustProxy: env.trustProxy, bodyLimit: 512 * 1024 });
  const secure = env.publicUrl?.startsWith('https://') ?? false;
  const wsOrigin = env.publicUrl?.replace(/^http/, 'ws');

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        // The QR decoder is WebAssembly.
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:', 'mediastream:'],
        connectSrc: ["'self'", ...(wsOrigin ? [wsOrigin] : [])],
        workerSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    strictTransportSecurity: secure ? { maxAge: 15_552_000 } : false,
    referrerPolicy: { policy: 'no-referrer' },
  });
  await app.register(rateLimit, { global: false });
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(), payment=()');
  });
  app.setErrorHandler((error, _request, reply) => {
    const { status, code, message } = describeError(error);
    return reply.status(status).send({ code, message });
  });
  app.addContentTypeParser(['image/png', 'image/jpeg', 'image/webp'], { parseAs: 'buffer', bodyLimit: PLAN_LIMIT }, (_request, body, done) => done(null, body));

  const { repo } = service;
  const isHost = async (request: FastifyRequest): Promise<boolean> => {
    const token = request.cookies[HOST_COOKIE];
    return Boolean(token) && repo.hostSession(token!);
  };
  /**
   * The cookie is SameSite=Strict, and every change must also carry a header that another site cannot send without
   * permission it will not get. Together they stop a malicious page from acting as the host.
   */
  const requireHost = async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    if (request.method !== 'GET' && request.headers['x-office-shadows'] !== '1') return reply.status(403).send({ code: 'forbidden', message: 'Request refused' });
    if (!(await isHost(request))) return reply.status(401).send({ code: 'signed_out', message: 'Sign in again' });
    return undefined;
  };

  /* ---------- Public ---------- */

  app.get('/healthz', async (_request, reply) => {
    await repo.db.query('SELECT 1', []);
    return reply.send({ ok: true, database: repo.db.kind });
  });

  // A whole office often shares one public address, so this limit has room for everybody joining at once.
  app.post('/api/join', { config: { rateLimit: { max: 200, timeWindow: '1 minute' } } }, async (request) => service.join(JoinSchema.parse(request.body)));

  app.get('/api/squad/:code', { config: { rateLimit: { max: 200, timeWindow: '1 minute' } } }, async (request) => {
    const code = z.string().length(6).parse((request.params as { code: string }).code).toUpperCase();
    const squad = Object.values(service.engine.state.squads).find((s) => s.code === code);
    must(squad, 'no_squad', 'No squad uses that code');
    return { name: squad.name, taken: service.engine.members(squad.id).map((m) => m.role) };
  });

  app.get('/api/plans/:floorId', async (request, reply) => {
    const bearer = request.headers.authorization?.replace(/^Bearer /, '');
    const allowed = (bearer && (await service.authenticate(bearer))) || (await isHost(request));
    if (!allowed) return reply.status(401).send({ code: 'signed_out', message: 'Join the match to see the map' });
    const plan = await repo.plan((request.params as { floorId: string }).floorId);
    if (!plan) return reply.status(404).send({ code: 'no_plan', message: 'This floor has no plan' });
    return reply.header('Cache-Control', 'private, max-age=600').type(plan.mime).send(plan.bytes);
  });

  /* ---------- Host sign-in ---------- */

  app.post('/api/host/login', { config: { rateLimit: { max: 8, timeWindow: '5 minutes' } } }, async (request, reply) => {
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(request.body);
    if (!samePassword(password, env.hostPassword)) {
      await repo.audit('login.failed', {});
      return reply.status(401).send({ code: 'bad_password', message: 'That password is not right' });
    }
    const token = newSecret();
    await repo.addHostSession(token, HOST_SESSION_HOURS);
    await repo.audit('login', {});
    return reply
      .setCookie(HOST_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge: HOST_SESSION_HOURS * 3600 })
      .send({ ok: true });
  });

  await app.register(async (host) => {
    host.addHook('onRequest', requireHost);

    host.get('/api/host/session', async () => ({ ok: true, publicUrl: env.publicUrl ?? null }));
    host.post('/api/host/logout', async (request, reply) => {
      await repo.deleteHostSession(request.cookies[HOST_COOKIE]!);
      return reply.clearCookie(HOST_COOKIE, { path: '/' }).send({ ok: true });
    });

    host.post('/api/host/command', async (request) => service.host(HostCommandSchema.parse(request.body)));
    host.post('/api/host/match', async (request) => {
      const { keepSquads, config } = z.object({ keepSquads: z.boolean(), config: z.unknown().optional() }).parse(request.body);
      return service.newMatch(keepSquads, config);
    });
    host.get('/api/host/presets', async () => ({ full: defaultConfig(), practice: practiceConfig() }));
    host.post('/api/host/relink', async (request) => {
      const { playerId } = z.object({ playerId: z.string() }).parse(request.body);
      return { token: await service.relink(playerId) };
    });

    host.get('/api/host/campus', async () => ({ ...(await repo.loadCampus()), codes: await repo.stationCodes(), prefix: STATION_PREFIX }));
    host.put('/api/host/campus', async (request) => {
      const { campus, revision } = z.object({ campus: CampusSchema, revision: z.number().int().min(0) }).parse(request.body);
      const next = await repo.saveCampus(campus, revision);
      await repo.audit('campus.save', { revision: next });
      await service.refreshContent();
      return { ...(await repo.loadCampus()), codes: await repo.stationCodes(), prefix: STATION_PREFIX };
    });
    host.post('/api/host/campus/sample', async (request) => {
      const { revision } = z.object({ revision: z.number().int().min(0) }).parse(request.body);
      await repo.saveCampus(sampleCampus(), revision);
      await service.refreshContent();
      return { ...(await repo.loadCampus()), codes: await repo.stationCodes(), prefix: STATION_PREFIX };
    });
    host.post('/api/host/campus/codes', async (request) => {
      const { ids } = z.object({ ids: z.array(z.string()).min(1).max(150) }).parse(request.body);
      must(service.engine.state.status === 'lobby' || service.engine.state.status === 'ended', 'running', 'Codes cannot change during a match');
      await repo.changeStationCodes(ids);
      await repo.audit('campus.codes', { ids });
      await service.refreshContent();
      return { codes: await repo.stationCodes() };
    });
    host.put('/api/host/plans/:floorId', { bodyLimit: PLAN_LIMIT }, async (request) => {
      const { floorId } = request.params as { floorId: string };
      const bytes = request.body;
      const mime = Buffer.isBuffer(bytes) ? imageType(bytes) : null;
      must(mime, 'bad_image', 'Use a PNG, JPEG or WebP image up to 4 MB');
      await repo.savePlan(floorId, mime, bytes as Buffer);
      await service.refreshContent();
      return { ok: true };
    });
    host.delete('/api/host/plans/:floorId', async (request) => {
      await repo.deletePlan((request.params as { floorId: string }).floorId);
      await service.refreshContent();
      return { ok: true };
    });

    host.post('/api/host/badges', async (request) => {
      const { count } = z.object({ count: z.number().int().min(1).max(120) }).parse(request.body);
      const tags = await repo.ensureBadgeTags(count);
      await service.refreshContent();
      return { prefix: TAG_PREFIX, badges: Object.entries(tags).map(([code, number]) => ({ code, number })).filter((b) => b.number <= count).sort((a, b) => a.number - b.number) };
    });

    host.get('/api/host/feed', async () => repo.feed(service.engine.state.id, 200));
    host.get('/api/host/audit', async () => repo.auditLog(200));
    host.get('/api/host/history', async () => repo.history());
    host.delete('/api/host/history/:id', async (request) => {
      const { id } = request.params as { id: string };
      must(id !== service.engine.state.id, 'current', 'Open a new match before deleting this one');
      await repo.deleteMatch(id);
      await repo.audit('history.delete', { id });
      return { ok: true };
    });

    const lag = monitorEventLoopDelay({ resolution: 20 });
    lag.enable();
    host.addHook('onClose', async () => { lag.disable(); });
    host.get('/api/host/metrics', async () => {
      const m = service.metrics;
      return {
        ...m, connected: service.connected, pushMsMean: m.pushes ? m.pushMsTotal / m.pushes : 0, database: repo.db.kind,
        eventLoopP99Ms: lag.percentile(99) / 1e6, memoryMb: Math.round(process.memoryUsage().rss / 1048576), cpuSec: process.cpuUsage().user / 1e6 + process.cpuUsage().system / 1e6,
      };
    });
  });

  /* ---------- Web files ---------- */

  if (existsSync(webRoot)) {
    await app.register(fastifyStatic, {
      root: webRoot,
      preCompressed: true,
      setHeaders: (reply, path) => {
        // Built files have their hash in the name. Pages and the service worker must always be checked for updates.
        reply.header('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.get('/host', async (_request, reply) => reply.sendFile('host.html'));
    // The path a printed join poster points at. The code itself stays in the URL for the page to read.
    app.get('/join/:code', async (_request, reply) => reply.sendFile('index.html'));
  }

  attachSockets(app, service, env.trustProxy);
  return app;
}
