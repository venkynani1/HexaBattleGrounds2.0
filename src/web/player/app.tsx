import { Icon } from '../ui/icons.tsx';
import { Button } from '../ui/common.tsx';
import { useWakeLock } from '../lib/wake-lock.ts';
import { Down } from './down.tsx';
import { Game } from './game.tsx';
import { Join } from './join.tsx';
import { Lobby } from './lobby.tsx';
import { Results } from './results.tsx';
import { useStore } from './store.ts';

export function App() {
  const { token, view, campus, online } = useStore();
  const status = view?.match.status;
  useWakeLock(status === 'deploy' || status === 'live' || status === 'finale');

  return (
    <>
      {!token ? <Join /> : !view?.me || !campus ? <Connecting /> : status === 'lobby' ? <Lobby view={view} /> : status === 'ended' ? <Results view={view} /> : <Game view={view} campus={campus} />}
      {view?.me && !online && <p className="offline" role="status">Reconnecting. The match goes on, and your place is safe.</p>}
      {view?.clock.paused && status !== 'ended' && <Stopped emergency={view.clock.emergency} message={view.clock.pauseMessage} />}
      {view && !view.clock.paused && view.me?.recoverAt !== null && (status === 'live' || status === 'finale') && <Down view={view} />}
      <Toasts />
    </>
  );
}

function Connecting() {
  const signOut = useStore((s) => s.signOut);
  return (
    <main className="page centred">
      <span className="plate"><Icon name="scout" size={40} /></span>
      <h2>Finding your match</h2>
      <p className="soft">This needs a connection to the game server.</p>
      <Button kind="quiet" onClick={() => signOut('')}>Leave and join again</Button>
    </main>
  );
}

function Stopped({ emergency, message }: { emergency: boolean; message: string }) {
  return (
    <div className={`cover ${emergency ? 'emergency' : ''}`} role="alert">
      {emergency && <Icon name="warning" size={88} />}
      <h1>{emergency ? 'Stop' : 'Paused'}</h1>
      <p>{emergency ? message : 'The Game Master has paused the match. Stay where you are. No time is being lost.'}</p>
    </div>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status">
      {toasts.map((t) => <p key={t.id} className={`toast ${t.tone}`}>{t.text}</p>)}
    </div>
  );
}
