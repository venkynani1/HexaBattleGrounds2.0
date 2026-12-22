import type { FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import { z } from 'zod';
import { PlayerCommandSchema } from '../shared/protocol.ts';
import type { Ack } from '../shared/protocol.ts';
import { describeError, HOST_COOKIE } from './app.ts';
import { RateLimiter } from './limits.ts';
import type { MatchService, PlayerLink } from './match-service.ts';

const EnvelopeSchema = z.object({ cid: z.string().min(8).max(64), command: PlayerCommandSchema });
const REMEMBERED = 32;

/** Browsers always say which site opened a WebSocket. Only our own pages may. */
const sameSite = (origin: string | undefined, host: string | undefined): boolean => {
  if (!origin) return true;
  try { return new URL(origin).host === host; } catch { return false; }
};

export function attachSockets(app: FastifyInstance, service: MatchService, trustProxy: boolean): Server {
  const io = new Server(app.server, {
    serveClient: false,
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 15_000,
    pingTimeout: 20_000,
    allowRequest: (request, done) => {
      const forwarded = trustProxy ? request.headers['x-forwarded-host'] : undefined;
      done(null, sameSite(request.headers.origin, typeof forwarded === 'string' ? forwarded : request.headers.host));
    },
  });
  app.addHook('preClose', async () => { await io.close(); });

  const limiter = new RateLimiter(8, 24);
  /** Answers already given, per player. A phone that lost its connection can safely ask again. */
  const answered = new Map<string, Map<string, Ack>>();

  io.use((socket, next) => {
    const token: unknown = socket.handshake.auth.token;
    if (typeof token !== 'string' || token.length > 100) return next(new Error('signed_out'));
    return service.authenticate(token).then(
      (playerId) => {
        if (!playerId) return next(new Error('signed_out'));
        socket.data.playerId = playerId;
        return next();
      },
      () => next(new Error('unavailable')),
    );
  });

  io.on('connection', (socket) => {
    const playerId = socket.data.playerId as string;
    const link: PlayerLink = {
      view: (patch) => socket.emit('view', patch),
      campus: (campus) => socket.emit('campus', campus),
      board: (rows) => socket.emit('board', rows),
      notice: (notice) => socket.emit('notice', notice),
      close: (reason) => { socket.emit('closed', reason); socket.disconnect(true); },
    };
    service.connect(playerId, link);
    socket.on('disconnect', () => service.disconnect(playerId, link));
    socket.on('command', (message: unknown, reply: unknown) => {
      if (typeof reply !== 'function') return;
      const send = reply as (ack: Ack) => void;
      if (!limiter.allow(playerId)) return send({ ok: false, code: 'slow_down', message: 'Slow down a little' });
      const parsed = EnvelopeSchema.safeParse(message);
      if (!parsed.success) return send({ ok: false, code: 'invalid', message: 'That did not look right. Try again' });
      const { cid, command } = parsed.data;
      let memory = answered.get(playerId);
      if (!memory) answered.set(playerId, (memory = new Map()));
      const before = memory.get(cid);
      if (before) return send(before);
      let ack: Ack;
      try {
        ack = { ok: true, data: service.command(playerId, command) };
      } catch (error) {
        const { code, message: text } = describeError(error);
        ack = { ok: false, code, message: text };
      }
      memory.set(cid, ack);
      if (memory.size > REMEMBERED) memory.delete(memory.keys().next().value!);
      return send(ack);
    });
  });

  const host = io.of('/host');
  host.use((socket, next) => {
    const cookies = app.parseCookie(socket.handshake.headers.cookie ?? '');
    const token = cookies[HOST_COOKIE];
    if (!token) return next(new Error('signed_out'));
    return service.repo.hostSession(token).then((ok) => next(ok ? undefined : new Error('signed_out')), () => next(new Error('unavailable')));
  });
  host.on('connection', (socket) => {
    const leave = service.connectHost({ view: (view) => socket.emit('view', view), notice: (notice) => socket.emit('notice', notice) });
    socket.on('disconnect', leave);
  });
  return io;
}
