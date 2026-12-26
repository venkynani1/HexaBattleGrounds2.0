import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { allZones, CampusSchema } from '../shared/campus.ts';
import type { Campus } from '../shared/campus.ts';
import { HostCommandSchema, JoinSchema } from '../shared/protocol.ts';
import { sampleCampus } from '../shared/sample-campus.ts';
import { campusReport, readTemplate, templates } from './campus-report.ts';
import { newId, newSecret, STATION_PREFIX, TAG_PREFIX } from './engine/ids.ts';
import { must } from './engine/state.ts';
import type { Env } from './env.ts';
import { describeError } from './errors.ts';
import { imageType, inOrder, redraw } from './images.ts';
import type { MatchService } from './match-service.ts';
import { attachSockets } from './sockets.ts';

export const HOST_COOKIE = 'os_host';
const HOST_SESSION_HOURS = 16;
const PLAN_LIMIT = 4 * 1024 * 1024;
const PHOTO_LIMIT = 600 * 1024;

const digest = (text: string) => createHash('sha256').update(text).digest();
export const samePassword = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));

export async function buildApp(service: MatchService, env: Env, webRoot: string): Promise<FastifyInstance> {
  const app = Fastify({ trustProxy: (_address: string, hop: number) => hop < env.trustProxy, bodyLimit: 512 * 1024 });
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
  // With several servers, another one may have changed the match since this one last looked.
  app.addHook('preHandler', async (request) => { if (request.url.startsWith('/api/')) await service.fresh(); });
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

  const player = async (request: FastifyRequest): Promise<string | null> => {
    const bearer = request.headers.authorization?.replace(/^Bearer /, '');
    return bearer ? service.authenticate(bearer) : null;
  };
  app.put('/api/photo', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const id = await player(request);
    if (!id) return reply.status(401).send({ code: 'signed_out', message: 'Join the match first' });
    const bytes = await inOrder(() => redraw(request.body, PHOTO_LIMIT));
    await service.setPhoto(id, bytes);
    return { ok: true };
  });

  /* Entries for photo events. The phone makes up the photo's id, so that sending it again after a lost answer is safe. */
  app.put('/api/event-photo/:eventId/:photoId', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const id = await player(request);
    if (!id) return reply.status(401).send({ code: 'signed_out', message: 'Join the match first' });
    const { eventId, photoId } = z.object({ eventId: z.string().max(64), photoId: z.string().regex(/^[\w-]{16,40}$/) }).parse(request.params);
    const seq = await inOrder(async () => service.addEventPhoto(id, eventId, photoId, await redraw(request.body, PHOTO_LIMIT)));
    return { seq };
  });
  app.get('/api/event-photo/:photoId', async (request, reply) => {
    const { photoId } = request.params as { photoId: string };
    const viewer = await player(request);
    const allowed = viewer !== null || (await isHost(request));
    const photo = allowed ? await repo.eventPhoto(photoId) : null;
    // Other squads get the same answer whether a photo exists or not.
    if (!photo || (viewer !== null && service.engine.player(viewer).squadId !== photo.squadId)) return reply.status(404).send({ code: 'no_photo', message: 'That photo has been removed' });
    return reply.header('Cache-Control', 'private, no-store').type('image/jpeg').send(photo.bytes);
  });
  // Anyone in the squad may take the photo down, not only the person who took it.
  app.delete('/api/photo', async (request, reply) => {
    const id = await player(request);
    if (!id) return reply.status(401).send({ code: 'signed_out', message: 'Join the match first' });
    const { squadId, name } = service.engine.player(id);
    await service.removePhoto(squadId, name);
    return { ok: true };
  });
  app.get('/api/photo/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const viewer = await player(request);
    const own = viewer !== null && service.engine.squad(service.engine.player(viewer).squadId).photo?.id === id;
    if (!own && !(await isHost(request))) return reply.status(401).send({ code: 'signed_out', message: 'Only that squad and the Game Master can see this' });
    const bytes = await repo.photo(id);
    if (!bytes) return reply.status(404).send({ code: 'no_photo', message: 'That photo has been removed' });
    return reply.header('Cache-Control', 'private, no-store').type('image/jpeg').send(bytes);
  });

  app.get('/api/plans/:floorId', async (request, reply) => {
    const bearer = request.headers.authorization?.replace(/^Bearer /, '');
    const { floorId } = request.params as { floorId: string };
    const player = Boolean(bearer && (await service.authenticate(bearer)));
    if (!player && !(await isHost(request))) return reply.status(401).send({ code: 'signed_out', message: 'Join the match to see the map' });
    // Players get the map of the campus they play on. Drafts, old versions and the live hunt's plans are for the Game Master.
    const shown = !player || (!service.engine.state.config.hunt && service.campus.buildings.some((b) => b.floors.some((f) => f.id === floorId)));
    const plan = shown ? await repo.plan(floorId) : null;
    if (!plan) return reply.status(404).send({ code: 'no_plan', message: 'This floor has no plan' });
    return reply.header('Cache-Control', 'private, max-age=600').type(plan.mime).send(plan.bytes);
  });

  /* ---------- Host sign-in ---------- */

  app.post('/api/host/login', { config: { rateLimit: { max: 8, timeWindow: '5 minutes' } } }, async (request, reply) => {
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(request.body);
    // Counted in the database too, because the limit above only knows about this one server.
    must(await repo.loginAllowed(request.ip), 'slow_down', 'Too many attempts. Wait a few minutes');
    if (!samePassword(password, env.hostPassword)) {
      await repo.loginFailed(request.ip);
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
    host.post('/api/host/relink', async (request) => {
      const { playerId } = z.object({ playerId: z.string() }).parse(request.body);
      return { token: await service.relink(playerId) };
    });

    host.delete('/api/host/photo/:squadId', async (request) => {
      const { squadId } = request.params as { squadId: string };
      await service.removePhoto(squadId, 'The Game Master');
      await repo.audit('photo.delete', { squadId });
      return { ok: true };
    });

    host.delete('/api/host/event-photos', async (request) => {
      const { which } = z.object({ which: z.enum(['judged', 'all']) }).parse(request.query);
      const count = await service.purgeEventPhotos(which);
      await repo.audit('event-photos.delete', { which, count });
      return { count };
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
      await repo.saveCampus(sampleCampus(), revision, 'Replaced by the sample campus');
      await repo.audit('campus.sample', {});
      await service.refreshContent();
      return { ...(await repo.loadCampus()), codes: await repo.stationCodes(), prefix: STATION_PREFIX };
    });
    /* Drafts and versions. Nothing here touches the current campus until the Game Master makes something current. */
    const idOf = (request: FastifyRequest) => (request.params as { id: string }).id;
    const report = async (campus: Campus) => campusReport(campus, (await repo.loadCampus()).campus, await repo.stationCodes(), service.engine.state.config);
    const activate = async (campus: Campus, revision: number, reason: string, codes?: Record<string, string>) => {
      must(service.engine.state.status === 'lobby' || service.engine.state.status === 'ended', 'running', 'The campus cannot be replaced during a match');
      await repo.saveCampus(campus, revision, reason, codes);
      await service.refreshContent();
      return { ...(await repo.loadCampus()), codes: await repo.stationCodes(), prefix: STATION_PREFIX };
    };
    const Revision = z.object({ revision: z.number().int().min(0) });
    const big = { bodyLimit: 2 * 1024 * 1024 };

    host.get('/api/host/campus/versions', async () => repo.versions());
    host.get('/api/host/campus/versions/:id', async (request) => {
      const found = await repo.version(z.coerce.number().int().parse(idOf(request)));
      must(found, 'gone', 'That version no longer exists');
      return { campus: found.campus, report: await report(found.campus) };
    });
    host.post('/api/host/campus/versions/:id/restore', async (request) => {
      const { revision } = Revision.parse(request.body);
      const id = z.coerce.number().int().parse(idOf(request));
      const found = await repo.version(id);
      must(found, 'gone', 'That version no longer exists');
      const out = await activate(found.campus, revision, 'Rolled back', found.codes);
      await repo.audit('campus.restore', { version: id, name: found.campus.name });
      return out;
    });
    host.get('/api/host/templates', async () => templates(env.templatesDir));
    host.get('/api/host/drafts', async () => repo.drafts());
    host.post('/api/host/drafts', big, async (request) => {
      const body = z.union([z.object({ template: z.string().max(120) }), z.object({ campus: CampusSchema })]).parse(request.body);
      let campus: Campus | null;
      if ('campus' in body) campus = body.campus;
      else {
        must((await templates(env.templatesDir)).some((t) => t.file === body.template), 'gone', 'That file is not in the templates folder');
        campus = await readTemplate(env.templatesDir, body.template);
      }
      must(campus, 'bad_file', 'That campus file has a mistake');
      const id = newId();
      await repo.addDraft(id, campus);
      await repo.audit('draft.add', { id, name: campus.name });
      return { id };
    });
    host.get('/api/host/drafts/:id', async (request) => {
      const found = await repo.draft(idOf(request));
      must(found, 'gone', 'That draft no longer exists');
      return { ...found, report: await report(found.campus) };
    });
    host.put('/api/host/drafts/:id', big, async (request) => {
      const { campus, revision } = Revision.extend({ campus: CampusSchema }).parse(request.body);
      const next = await repo.saveDraft(idOf(request), campus, revision);
      return { campus, revision: next, report: await report(campus) };
    });
    host.delete('/api/host/drafts/:id', async (request) => {
      await repo.deleteDraft(idOf(request));
      await repo.audit('draft.delete', { id: idOf(request) });
      return { ok: true };
    });
    host.post('/api/host/drafts/:id/activate', async (request) => {
      const { revision } = Revision.parse(request.body);
      const found = await repo.draft(idOf(request));
      must(found, 'gone', 'That draft no longer exists');
      const out = await activate(found.campus, revision, `Replaced by the draft “${found.campus.name}”`);
      await repo.audit('campus.activate', { draft: idOf(request), name: found.campus.name, zones: allZones(found.campus).length });
      return out;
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

    host.get('/api/host/feed', async (request) => {
      const { q, before } = z.object({ q: z.string().trim().max(60).default(''), before: z.coerce.number().int().optional() }).parse(request.query);
      return repo.feed(service.engine.state.id, 200, q, before ?? null);
    });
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

  attachSockets(app, service, { trustProxy: env.trustProxy > 0, rotateMs: env.rotateMs });
  return app;
}
