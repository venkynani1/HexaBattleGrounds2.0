import { useMemo } from 'react';
import type { CampusView, PlayerView } from '../../shared/protocol.ts';
import { Icon } from '../ui/icons.tsx';
import { Button } from '../ui/common.tsx';
import { useWakeLock } from '../lib/wake-lock.ts';
import { Down } from './down.tsx';
import { Game } from './game.tsx';
import { Join, Logo } from './join.tsx';
import { Lobby } from './lobby.tsx';
import { useLiveLocation } from './location.ts';
import { Results } from './results.tsx';
import { useStore } from './store.ts';

/** Where stations are secret, the ones the squad has found arrive with its own view. */
function useFoundStations(campus: CampusView | null, view: PlayerView | null): CampusView | null {
  const stations = view?.match?.config.hunt ? view.stations : null;
  return useMemo(() => {
    if (!campus || !stations) return campus;
    return { ...campus, stations: stations.flatMap((s) => (s.spot ? [{ id: s.id, label: s.spot.label, zoneId: s.spot.zoneId, position: s.spot.position, core: s.spot.core, geo: false }] : [])) };
  }, [campus, stations]);
}

export function App() {
  const { token, view, campus: sent, online } = useStore();
  const campus = useFoundStations(sent, view);
  useLiveLocation(view, online);
  const status = view?.match.status;
  useWakeLock(status === 'deploy' || status === 'live' || status === 'finale');

  return (
    <>
      {!token ? <Join /> : !view?.me || !campus ? <Connecting /> : status === 'lobby' ? <Lobby view={view} /> : status === 'ended' ? <Results view={view} /> : <Game view={view} campus={campus} />}
      {view?.me && !online && <p className="offline" role="status">Reconnecting. The match goes on, and your place is safe.</p>}
      {view?.clock.paused && status !== 'ended' && <Stopped emergency={view.clock.emergency} message={view.clock.pauseMessage} />}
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

function Stopped({ emergency, message }: { emergency: boolean; message: string }) {
  return (
    <div className={`cover ${emergency ? 'emergency' : ''}`} role="alert">
      {emergency && <Icon name="warning" size={88} />}
      <h1>{emergency ? 'Stop' : 'Paused'}</h1>
      <p>{emergency ? message : 'The Game Master has paused the match. Stay where you are. No time is being lost.'}</p>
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
