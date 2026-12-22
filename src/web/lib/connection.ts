import type { Socket } from 'socket.io-client';

/** Shorter gaps than this are routine, so the screen does not mention them. */
const QUIET_MS = 1_500;
const IDLE_MS = 30 * 60_000;

/**
 * Keeps a page connected through the short breaks that some hosts impose, and lets go when nobody is there: a
 * forgotten tab with no match running would otherwise keep a server awake and use up a free allowance.
 * Returns a function that ends it.
 */
export function stayConnected(s: Socket, setOnline: (online: boolean) => void, mayRest: () => boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resting = false;
  let used = Date.now();
  s.on('connect', () => { clearTimeout(timer); setOnline(true); });
  s.on('disconnect', (reason) => {
    clearTimeout(timer);
    timer = setTimeout(() => setOnline(false), QUIET_MS);
    // The socket does not redial by itself when it was the server that hung up.
    if (reason === 'io server disconnect') s.connect();
  });
  s.on('rotate', () => { s.disconnect().connect(); });
  const active = () => {
    used = Date.now();
    if (resting) { resting = false; s.connect(); }
  };
  const seen = () => { if (!document.hidden) active(); };
  addEventListener('pointerdown', active, { passive: true });
  addEventListener('keydown', active, { passive: true });
  document.addEventListener('visibilitychange', seen);
  const watch = setInterval(() => {
    if (resting || !s.connected || !mayRest() || Date.now() - used < IDLE_MS) return;
    resting = true;
    s.disconnect();
  }, 60_000);
  return () => {
    removeEventListener('pointerdown', active);
    removeEventListener('keydown', active);
    document.removeEventListener('visibilitychange', seen);
    clearInterval(watch);
    clearTimeout(timer);
    s.disconnect();
  };
}
