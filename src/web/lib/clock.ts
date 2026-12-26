import { useEffect, useState } from 'react';

/*
 * The server's match clock, carried forward locally between updates. Every countdown reads this and not the phone's
 * own clock, which may be wrong.
 */
let base = 0;
let receivedAt = 0;
let paused = true;

export function setClock(now: number, isPaused: boolean): void {
  base = now;
  receivedAt = performance.now();
  paused = isPaused;
}
export const matchNow = (): number => (paused ? base : base + performance.now() - receivedAt);

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

/** Re-renders the caller four times a second with the current match time. */
export function useMatchNow(): number {
  const [now, setNow] = useState(matchNow);
  useEffect(() => {
    const update = () => setNow(matchNow());
    listeners.add(update);
    timer ??= setInterval(() => { for (const l of listeners) l(); }, 250);
    return () => {
      listeners.delete(update);
      if (listeners.size === 0) { clearInterval(timer); timer = undefined; }
    };
  }, []);
  return now;
}

export function formatTime(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const tail = `${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
  return h ? `${h}:${tail}` : tail;
}
