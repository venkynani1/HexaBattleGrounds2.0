import type { FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import { z } from 'zod';
import { PlayerCommandSchema } from '../shared/protocol.ts';
import type { Ack } from '../shared/protocol.ts';
import { HOST_COOKIE } from './app.ts';
import { RateLimiter } from './limits.ts';
import type { MatchService, PlayerLink } from './match-service.ts';

const EnvelopeSchema = z.object({ cid: z.string().min(8).max(64), command: PlayerCommandSchema });

/** Browsers always say which site opened a WebSocket. Only our own pages may. */
const sameSite = (origin: string | undefined, host: string | undefined): boolean => {
  if (!origin) return true;
  try { return new URL(origin).host === host; } catch { return false; }
};

/** Lets a phone that has just woken up find out whether its connection still works. */
const answer = (reply: unknown): void => { if (typeof reply === 'function') (reply as () => void)(); };

export function attachSockets(app: FastifyInstance, service: MatchService, { trustProxy, rotateMs }: { trustProxy: boolean; rotateMs?: number }): Server {
  const io = new Server(app.server, {
    serveClient: false,
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 10_000,
    pingTimeout: 12_000,
    allowRequest: (request, done) => {
      const forwarded = trustProxy ? request.headers['x-forwarded-host'] : undefined;
      done(null, sameSite(request.headers.origin, typeof forwarded === 'string' ? forwarded : request.headers.host));
    },
  });
  app.addHook('preClose', async () => { await io.close(); });

  const limiter = new RateLimiter(8, 24);
  /**
   * Some hosts cut every connection after a few minutes. Asking the page to reconnect shortly before that costs it a
   * moment, where a cut would cost it several seconds. Spread out, so that phones do not all come back at once.
   */
  const rotate = (socket: Socket) => {
    if (!rotateMs) return;
    const ask = setTimeout(() => socket.emit('rotate'), rotateMs * (0.85 + Math.random() * 0.15));
    const cut = setTimeout(() => socket.disconnect(true), rotateMs + 5_000);
    socket.on('disconnect', () => { clearTimeout(ask); clearTimeout(cut); });
  };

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
      people: (rows, all) => socket.emit('people', rows, all),
      notice: (notice) => socket.emit('notice', notice),
      close: (reason) => { socket.emit('closed', reason); socket.disconnect(true); },
      retry: () => socket.emit('rotate'),
    };
    service.connect(playerId, link);
    rotate(socket);
    socket.on('disconnect', () => service.disconnect(playerId, link));
    socket.on('hello', answer);
    socket.on('command', (message: unknown, reply: unknown) => {
      if (typeof reply !== 'function') return;
      const send = reply as (ack: Ack) => void;
      if (!limiter.allow(playerId)) return send({ ok: false, code: 'slow_down', message: 'Slow down a little' });
      const parsed = EnvelopeSchema.safeParse(message);
      if (!parsed.success) return send({ ok: false, code: 'invalid', message: 'That did not look right. Try again' });
      const { cid, command } = parsed.data;
      void service.command(playerId, cid, command).then(send, (error: unknown) => {
        // Saying nothing makes the phone try again with the same id, which is safe.
        console.error('Command not saved:', error instanceof Error ? error.message : error);
      });
    });
  });

  const host = io.of('/host');
  host.use((socket, next) => {
    const cookies = app.parseCookie(socket.handshake.headers.cookie ?? '');
    const token = cookies[HOST_COOKIE];
    if (!token) return next(new Error('signed_out'));
    return service.repo.hostSession(token).then(async (ok) => {
      if (ok) await service.fresh();
      next(ok ? undefined : new Error('signed_out'));
    }).catch(() => next(new Error('unavailable')));
  });
  host.on('connection', (socket) => {
    const leave = service.connectHost({ view: (view) => socket.emit('view', view), notice: (notice) => socket.emit('notice', notice) });
    socket.on('disconnect', leave);
    socket.on('hello', answer);
    rotate(socket);
  });
  return io;
}
