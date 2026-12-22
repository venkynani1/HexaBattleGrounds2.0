import { useEffect } from 'react';

/** Keeps the screen on while a match is running. Browsers drop the lock whenever the app is hidden, so ask again. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return undefined;
    let lock: WakeLockSentinel | undefined;
    let stopped = false;
    const take = () => {
      if (document.hidden || stopped) return;
      navigator.wakeLock.request('screen').then((l) => { if (stopped) void l.release(); else lock = l; }, () => undefined);
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => { stopped = true; document.removeEventListener('visibilitychange', take); void lock?.release(); };
  }, [active]);
}
