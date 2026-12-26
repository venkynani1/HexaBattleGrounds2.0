import { useEffect, useState } from 'react';
import { metresBetween } from '../../shared/geo.ts';
import type { PlayerView, Position } from '../../shared/protocol.ts';
import { send, useStore } from './store.ts';

const KEY = 'os.location';
/** Often enough to follow someone who walks, and kind to batteries and data plans. */
const EVERY_MS = 8_000;
const MOVED_M = 6;
/** Someone standing still is confirmed now and then, so that their place does not look old. */
const STILL_HERE_MS = 45_000;
const WANTED: PositionOptions = { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 };

const listeners = new Set<() => void>();
export const sharesLocation = (): boolean => localStorage.getItem(KEY) === '1';
function remember(on: boolean): void {
  if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY);
  for (const l of listeners) l();
}

/** Whether this phone shares its location, kept true on every screen that shows it. */
export function useSharesLocation(): boolean {
  const [on, setOn] = useState(sharesLocation);
  useEffect(() => {
    const update = () => setOn(sharesLocation());
    listeners.add(update);
    return () => { listeners.delete(update); };
  }, []);
  return on;
}

const read = ({ coords }: GeolocationPosition): Position => ({ lat: coords.latitude, lng: coords.longitude, accuracyM: coords.accuracy });

/** Asks the phone for permission. Indoors it may allow this and still not know where it is, which is fine. */
export function turnOnLocation(): Promise<boolean> {
  const { toast } = useStore.getState();
  if (!navigator.geolocation) { toast('This browser cannot share a location. Ask the Game Master', 'warn'); return Promise.resolve(false); }
  return new Promise((done) => {
    navigator.geolocation.getCurrentPosition(
      () => { remember(true); done(true); },
      (e) => {
        const allowed = e.code !== e.PERMISSION_DENIED;
        if (allowed) remember(true);
        else toast('Your phone blocked location for this page. Allow it in the browser’s site settings, then try again', 'warn');
        done(allowed);
      }, WANTED,
    );
  });
}
/** Takes effect here at once. The server forgets the last position as soon as it hears of it, and says so. */
export function turnOffLocation(): void { remember(false); }

/** One reading for a scan. Gives up quickly, because a scan must not wait for satellites. */
export function currentPosition(): Promise<Position | undefined> {
  if (!sharesLocation() || !navigator.geolocation) return Promise.resolve(undefined);
  return new Promise((done) => {
    navigator.geolocation.getCurrentPosition((p) => done(read(p)), () => done(undefined), { enableHighAccuracy: true, timeout: 4_000, maximumAge: 15_000 });
  });
}

/** Tells the server whether this phone shares, and during a match where it is. */
export function useLiveLocation(view: PlayerView | null, online: boolean): void {
  const on = useSharesLocation();
  const hunt = view?.match?.config.hunt ?? false;
  const heard = view?.me?.sharing ?? false;
  const status = view?.match?.status;
  const every = Math.max(EVERY_MS, (view?.match?.config.mapEverySec ?? 0) * 1000);
  const running = status === 'deploy' || status === 'live' || status === 'finale';

  useEffect(() => { if (hunt && online && on !== heard) void send({ type: 'locate', on }, true); }, [hunt, online, on, heard]);

  useEffect(() => {
    // The server has to know about the permission before a position means anything.
    if (!hunt || !on || !heard || !running || !navigator.geolocation) return undefined;
    let last: { position: Position; at: number } | null = null;
    const watch = navigator.geolocation.watchPosition((p) => {
      const position = read(p);
      const since = last ? performance.now() - last.at : Infinity;
      if (since < every || (last && since < STILL_HERE_MS && metresBetween(last.position, position) < MOVED_M)) return;
      last = { position, at: performance.now() };
      const consent = useStore.getState().view?.me.consent;
      // Under the permission the server knows about. One that was sent before a withdrawal no longer counts.
      void send({ type: 'locate', on: true, position, consent }, true);
    }, (e) => { if (e.code === e.PERMISSION_DENIED) remember(false); }, WANTED);
    return () => navigator.geolocation.clearWatch(watch);
  }, [hunt, on, heard, running, every]);
}
