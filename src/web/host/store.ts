import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { create } from 'zustand';
import type { FeedEntry, HostCommand, HostView, Notice } from '../../shared/protocol.ts';
import { api, ApiError } from '../lib/api.ts';
import { setClock } from '../lib/clock.ts';
import { feedback } from '../lib/feedback.ts';
import { DIAL_MS, stayConnected } from '../lib/connection.ts';

interface HostStore {
  session: 'checking' | 'out' | 'in';
  publicUrl: string;
  online: boolean;
  view: HostView | null;
  feed: FeedEntry[];
  message: { text: string; bad: boolean; id: number } | null;
  check(): Promise<void>;
  login(password: string): Promise<void>;
  logout(): Promise<void>;
  say(text: string, bad?: boolean): void;
}

let socket: Socket | undefined;
let hangUp: (() => void) | undefined;
let messageId = 0;

export const useHost = create<HostStore>((set, get) => ({
  session: 'checking', publicUrl: location.origin, online: false, view: null, feed: [], message: null,
  async check() {
    try {
      const { publicUrl } = await api<{ publicUrl: string | null }>('GET', '/api/host/session');
      set({ session: 'in', publicUrl: publicUrl ?? location.origin });
      set({ feed: await api<FeedEntry[]>('GET', '/api/host/feed') });
      connect();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) set({ session: 'out' });
      else setTimeout(() => void get().check(), 2_000);
    }
  },
  async login(password) {
    await api('POST', '/api/host/login', { password });
    await get().check();
  },
  async logout() {
    await api('POST', '/api/host/logout').catch(() => undefined);
    hangUp?.();
    set({ session: 'out', view: null, feed: [] });
  },
  say(text, bad = false) {
    const id = ++messageId;
    set({ message: { text, bad, id } });
    setTimeout(() => { if (get().message?.id === id) set({ message: null }); }, bad ? 9_000 : 4_000);
  },
}));

function connect(): void {
  hangUp?.();
  const s = io('/host', { transports: ['websocket'], timeout: DIAL_MS, withCredentials: true });
  socket = s;
  const { setState: set } = useHost;
  hangUp = stayConnected(s, (online) => set({ online }), () => !['deploy', 'live', 'finale'].includes(useHost.getState().view?.match.status ?? ''));
  s.on('connect_error', (e) => {
    if (e.message === 'signed_out') set({ session: 'out' });
    // A refusal from the server is not retried automatically, unlike a lost connection.
    else if (!s.active) setTimeout(() => { if (socket === s) s.connect(); }, 2_000);
  });
  s.on('view', (view: HostView) => { setClock(view.clock.now, view.clock.paused); set({ view }); });
  s.on('notice', (n: Notice) => {
    if (n.kind === 'hazard') { feedback('alert'); useHost.getState().say(n.text, true); }
    set((old) => ({ feed: [{ seq: Date.now() + n.id / 1e4, at: n.at, type: n.kind, text: n.text }, ...old.feed].slice(0, 300) }));
  });
}

/** Runs a host action and reports the outcome. Resolves to false if the server refused. */
export async function act(run: () => Promise<{ note?: string } | unknown>, done?: string): Promise<boolean> {
  const { say } = useHost.getState();
  try {
    const result = (await run()) as { note?: string } | undefined;
    const text = done ?? result?.note;
    if (text) say(text);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) useHost.setState({ session: 'out' });
    say((e as Error).message, true);
    return false;
  }
}
export const command = (c: HostCommand): Promise<boolean> => act(() => api('POST', '/api/host/command', c));

void useHost.getState().check();
