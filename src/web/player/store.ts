import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { create } from 'zustand';
import type { Ack, BoardRow, CampusView, Notice, PersonRow, PlayerCommand, PlayerView } from '../../shared/protocol.ts';
import { setClock } from '../lib/clock.ts';
import { feedback } from '../lib/feedback.ts';
import { stayConnected } from '../lib/connection.ts';

const TOKEN_KEY = 'os.token';
const GONE: Record<string, string> = {
  replaced: 'You opened the game on another phone or tab, so this one was signed out.',
  removed: 'You are no longer in this match.',
  new_match: 'The Game Master opened a new match. Join again with the new code.',
  signed_out: 'That session has ended. Join again.',
};

export interface Splash { id: number; title: string; text: string; tone: 'good' | 'bad' | 'info' | 'zone' }
export interface Toast { id: number; text: string; tone: Notice['tone'] }

interface Store {
  token: string | null;
  online: boolean;
  view: PlayerView | null;
  campus: CampusView | null;
  board: BoardRow[];
  /** Everyone's last known place, by player. Only in the live location game. */
  people: Record<string, PersonRow>;
  toasts: Toast[];
  log: Notice[];
  goodbye: string;
  hurtAt: number;
  /** The big announcement over the whole screen. */
  splash: Splash | null;
  signIn(token: string): void;
  signOut(reason: string): void;
  toast(text: string, tone?: Notice['tone']): void;
}

let socket: Socket | undefined;
let hangUp: (() => void) | undefined;
let toastId = 0;
/** When this phone last heard from the server, by its own clock. */
let heardAt = 0;
export const lastHeard = (): number => heardAt;

/** A link from the Game Master can carry a session to a new phone. It sits after the #, which browsers never send. */
function initialToken(): string | null {
  const linked = /^#link=([\w-]{20,100})$/.exec(location.hash)?.[1];
  if (linked) {
    localStorage.setItem(TOKEN_KEY, linked);
    history.replaceState(null, '', '/');
  }
  return linked ?? localStorage.getItem(TOKEN_KEY);
}

export const useStore = create<Store>((set) => ({
  token: null, online: false, view: null, campus: null, board: [], people: {}, toasts: [], log: [], goodbye: '', hurtAt: 0, splash: null,
  signIn(token) {
    localStorage.setItem(TOKEN_KEY, token);
    set({ token, goodbye: '' });
    connect(token);
  },
  signOut(reason) {
    localStorage.removeItem(TOKEN_KEY);
    hangUp?.();
    socket = undefined;
    set({ token: null, view: null, campus: null, online: false, board: [], people: {}, toasts: [], log: [], goodbye: GONE[reason] ?? '' });
  },
  toast(text, tone = 'info') {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text), { id, text, tone }].slice(-2) }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === 'bad' || tone === 'warn' ? 7_000 : 4_500);
  },
}));

/** The moments worth the whole screen. The notice itself is the small print under the title. */
const SPLASH: Partial<Record<string, { title: string; tone: Splash['tone'] }>> = {
  live: { title: 'Go!', tone: 'info' }, 'mission.done': { title: 'Cracked!', tone: 'good' }, 'mission.failed': { title: 'Failed', tone: 'bad' },
  pass: { title: 'Pass earned', tone: 'good' }, 'pass.scanned': { title: 'You’re in', tone: 'good' }, ring: { title: 'Zone closed', tone: 'zone' },
  finale: { title: 'Final zone', tone: 'zone' }, challenge: { title: 'Final challenge', tone: 'bad' }, 'core.captured': { title: 'Core captured', tone: 'good' },
  'mission.cancelled': { title: 'Called off', tone: 'info' }, 'event.start': { title: 'Surprise!', tone: 'info' }, 'catchup.done': { title: 'Made up', tone: 'good' },
};

/** Routine news goes to the log only. */
const QUIET = new Set(['join', 'scan', 'order', 'mission.start', 'knockout', 'pause', 'emergency', 'down', 'ended']);
const LOUD = new Set(['live', 'order', 'ring', 'ring.warning', 'zone.out', 'pass', 'pass.scanned', 'challenge', 'finale', 'supply_drop', 'announce', 'emergency', 'pause', 'broadcast', 'ended', 'outlook', 'quiet', 'event.start', 'event.won', 'spawn', 'mission.cancelled', 'help']);

function connect(token: string): void {
  hangUp?.();
  const s = io({ auth: { token }, transports: ['websocket'], reconnectionDelay: 500, reconnectionDelayMax: 5_000, randomizationFactor: 0.5 });
  socket = s;
  const { setState: set, getState: get } = useStore;
  hangUp = stayConnected(s, (online) => set({ online }), () => !['deploy', 'live', 'finale'].includes(get().view?.match.status ?? ''));
  s.on('connect_error', (error) => {
    if (error.message === 'signed_out') get().signOut('signed_out');
    // A refusal from the server is not retried automatically, unlike a lost connection.
    else if (!s.active) setTimeout(() => { if (socket === s) s.connect(); }, 1_500 + Math.random() * 2_000);
  });
  const hear = () => { heardAt = performance.now(); };
  s.onAny(hear);
  s.io.on('ping', hear);
  s.on('connect', hear);
  s.on('view', (patch: Partial<PlayerView>) => {
    if (patch.clock) setClock(patch.clock.now, patch.clock.paused);
    set((old) => ({ view: { ...old.view, ...patch } as PlayerView }));
  });
  s.on('campus', (campus: CampusView) => set({ campus }));
  s.on('board', (board: BoardRow[]) => set({ board }));
  s.on('people', (rows: PersonRow[], all: boolean) => set((old) => {
    const people = all ? {} : { ...old.people };
    for (const row of rows) { if (row.name) people[row.id] = row; else delete people[row.id]; }
    return { people };
  }));
  s.on('notice', (notice: Notice) => {
    set((old) => ({ log: [notice, ...old.log].slice(0, 60) }));
    if (notice.kind === 'hit' || notice.kind === 'hurt' || notice.kind === 'down') { set({ hurtAt: Date.now() }); feedback('hurt'); }
    else if (LOUD.has(notice.kind)) feedback('alert');
    const big = SPLASH[notice.kind];
    if (big) {
      const id = ++toastId;
      // A splash is newer than any toast still showing, and the two would overlap.
      set({ toasts: [], splash: { id, ...big, text: notice.text } });
      setTimeout(() => set((s) => (s.splash?.id === id ? { splash: null } : {})), 3_200);
    } else if (!QUIET.has(notice.kind)) get().toast(notice.text, notice.tone);
  });
  s.on('closed', (reason: string) => get().signOut(reason));
}

const newCommandId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Sends a command and waits for the server's verdict. On a poor connection the same command is retried with the same
 * id, and the server answers repeats from memory, so nothing ever happens twice.
 */
export async function send<T = { note: string; correct?: boolean }>(command: PlayerCommand, quiet = false): Promise<T | null> {
  const cid = newCommandId();
  const { toast } = useStore.getState();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (!socket) return null;
      const ack = (await socket.timeout(4_000).emitWithAck('command', { cid, command })) as Ack<T>;
      if (ack.ok) return ack.data;
      if (!quiet) toast(ack.message, 'warn');
      return null;
    } catch {
      // No answer in time. Try again, but not every phone in the building at the same moment.
      await new Promise((r) => { setTimeout(r, Math.random() * 600); });
    }
  }
  if (!quiet) toast('No answer from the server, so nothing is confirmed yet. Find better signal and try again', 'bad');
  return null;
}

const token = initialToken();
if (token) useStore.getState().signIn(token);
