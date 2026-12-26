import { useEffect, useState } from 'react';
import type { PlayerView } from '../../shared/protocol.ts';
import { Icon } from '../ui/icons.tsx';
import { Button } from '../ui/common.tsx';
import { useWakeLock } from '../lib/wake-lock.ts';
import { Down } from './down.tsx';
import { Game } from './game.tsx';
import { Join, Logo } from './join.tsx';
import { Lobby } from './lobby.tsx';
import { useLiveLocation } from './location.ts';
import { Results } from './results.tsx';
import { lastHeard, send, useStore } from './store.ts';

export function App() {
  const { token, view, campus, online } = useStore();
  useLiveLocation(view, online);
  const status = view?.match.status;
  useWakeLock(status === 'deploy' || status === 'live' || status === 'finale');

  return (
    <>
      {!token ? <Join /> : !view?.me || !campus ? <Connecting /> : status === 'lobby' ? <Lobby view={view} /> : status === 'ended' ? <Results view={view} /> : <Game view={view} campus={campus} />}
      {view?.me && !online && <Offline running={status === 'deploy' || status === 'live' || status === 'finale'} />}
      {view?.me && view.clock.paused && status !== 'ended' && <Stopped view={view} />}
      {view && !view.clock.paused && view.me?.recoverAt !== null && (status === 'live' || status === 'finale') && <Down view={view} />}
      <Splash />
      <Toasts />
    </>
  );
}

function Connecting() {
  const signOut = useStore((s) => s.signOut);
  return (
    <main className="page centred">
      <Logo />
      <h2>Finding your match</h2>
      <p className="soft">This needs a connection to the game server.</p>
      <Button kind="quiet" onClick={() => signOut('')}>Leave and join again</Button>
    </main>
  );
}

/** While there is no connection, nothing on the screen can be trusted, and this says so. */
function Offline({ running }: { running: boolean }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => { const t = setInterval(() => setNow(performance.now()), 1_000); return () => clearInterval(t); }, []);
  const age = Math.max(0, Math.round((now - lastHeard()) / 1000));
  return (
    <div className={`offline ${running && age >= LONG_GONE_SEC ? 'long' : ''}`} role="status">
      <strong>No connection for {age < 60 ? `${age} seconds` : `${Math.floor(age / 60)} min`}. Trying again.</strong>
      <span>{running && age >= LONG_GONE_SEC ? 'What you see is old. The Game Master may have stopped the match: stay where you are, look around and ask someone nearby. Your score and place are safe.' : 'Your place is safe. Nothing counts until this message goes away.'}</span>
    </div>
  );
}
const LONG_GONE_SEC = 12;

function Stopped({ view }: { view: PlayerView }) {
  const { emergency, pauseMessage } = view.clock;
  return (
    <div className={`cover ${emergency ? 'emergency' : ''}`} role="alert">
      {emergency && <Icon name="warning" size={88} />}
      <h1>{emergency ? 'Stop' : 'Paused'}</h1>
      <p>{emergency ? pauseMessage : 'The Game Master has paused the match. Stay where you are. No time is being lost.'}</p>
      {emergency && (view.me.acked ? <p className="acked"><Icon name="check" />The Game Master knows that you have seen this. Wait here.</p> : <Button className="ack" onClick={() => send({ type: 'ack' })}>I have stopped</Button>)}
    </div>
  );
}

/** The big moments, over everything but the camera and the emergency stop. It never blocks a tap. */
function Splash() {
  const splash = useStore((s) => s.splash);
  if (!splash) return null;
  return <div key={splash.id} className={`splash ${splash.tone}`} role="status"><strong>{splash.title}</strong><p>{splash.text}</p></div>;
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status">
      {toasts.map((t) => <p key={t.id} className={`toast ${t.tone}`}>{t.text}</p>)}
    </div>
  );
}
