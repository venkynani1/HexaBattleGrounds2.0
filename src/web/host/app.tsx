import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Countdown, Sheet } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import type { IconName } from '../ui/icons.tsx';
import { CampusEditor } from './campus-editor.tsx';
import { Control } from './control.tsx';
import { Events } from './events.tsx';
import { History } from './history.tsx';
import { Insights } from './insights.tsx';
import { MissionEditor } from './mission-editor.tsx';
import { Print } from './print.tsx';
import { Rules } from './rules.tsx';
import { Squads } from './squads.tsx';
import { command, useHost } from './store.ts';
import { useCampusStore } from './campus-store.ts';

type Page = 'control' | 'squads' | 'events' | 'insights' | 'campus' | 'missions' | 'print' | 'rules' | 'history';
const PAGES: { id: Page; name: string; icon: IconName }[] = [
  { id: 'control', name: 'Control', icon: 'aim' }, { id: 'squads', name: 'Squads', icon: 'squad' }, { id: 'events', name: 'Events', icon: 'star' }, { id: 'insights', name: 'Insights', icon: 'pulse' }, { id: 'campus', name: 'Campus', icon: 'map' },
  { id: 'missions', name: 'Missions', icon: 'mission' }, { id: 'print', name: 'Print', icon: 'scan' }, { id: 'rules', name: 'Rules', icon: 'lock' }, { id: 'history', name: 'History', icon: 'rank' },
];

export function HostApp() {
  const { session, view, online, message, logout } = useHost();
  const [page, setPage] = useState<Page>('control');
  const [squadId, setSquadId] = useState<string | null>(null);
  const unsaved = useCampusStore((s) => s.dirty);
  if (session === 'out') return <Login />;
  if (session === 'checking' || !view) return <p className="loading">Connecting to the server…</p>;

  const { match, clock } = view;
  const toJudge = view.specials.flatMap((x) => x.photos).filter((p) => p.status === 'pending').length;
  const showSquad = (id: string) => { setSquadId(id); setPage('squads'); };
  const target = match.status === 'deploy' ? match.liveAt : match.status === 'live' ? match.finaleAt : match.endAt;
  const running = match.status === 'deploy' || match.status === 'live' || match.status === 'finale';
  const phase = { lobby: 'Lobby', deploy: 'Deployment', live: 'Live', finale: 'Finale', ended: 'Finished' }[match.status];
  return (
    <div className="host">
      <header className="bar">
        <strong className="brand">Office Shadows</strong>
        <span className={`status ${clock.paused ? 'paused' : match.status}`}>{clock.emergency ? 'Emergency stop' : clock.paused ? 'Paused' : phase}{running && <b><Countdown to={target} /></b>}</span>
        {match.config.practice && <span className="tag">Practice</span>}
        {!online && <span className="tag bad-tag">Reconnecting. What you see is old</span>}
        {clock.emergency && <span className="tag bad-tag">{view.players.filter((p) => p.acked).length} of {view.players.length} confirmed</span>}
        <span className="grow" />
        {running && (clock.paused ? <Button kind="main" onClick={() => command({ type: 'resume' })}>Resume match</Button> : <Button onClick={() => command({ type: 'pause' })}>Pause</Button>)}
        {running && !clock.emergency && <Emergency />}
      </header>
      <nav aria-label="Dashboard">
        {PAGES.map((p) => (
          <button key={p.id} type="button" aria-current={page === p.id ? 'page' : undefined} onClick={() => setPage(p.id)}>
            <Icon name={p.icon} />{p.name}{unsaved && (p.id === 'campus' || p.id === 'missions') && <i className="dot" title="Unsaved changes" />}{p.id === 'events' && toJudge > 0 && <i className="nav-count" aria-label={`${toJudge} to judge`}>{toJudge}</i>}
          </button>
        ))}
        <button type="button" className="logout" onClick={() => void logout()}>Sign out</button>
      </nav>
      <main className="host-page">
        {page === 'control' && <Control view={view} onSquad={showSquad} onEvents={() => setPage('events')} />}
        {page === 'squads' && <Squads view={view} open={squadId} onOpen={setSquadId} />}
        {page === 'events' && <Events view={view} />}
        {page === 'insights' && <Insights view={view} />}
        {page === 'campus' && <CampusEditor />}
        {page === 'missions' && <MissionEditor />}
        {page === 'print' && <Print view={view} />}
        {page === 'rules' && <Rules view={view} />}
        {page === 'history' && <History view={view} />}
      </main>
      <p className={`message ${message ? 'on' : ''} ${message?.bad ? 'is-bad' : ''}`} role="status">{message?.text}</p>
    </div>
  );
}

function Emergency() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  return (
    <>
      <Button kind="danger" onClick={() => setOpen(true)}><Icon name="warning" />Emergency stop</Button>
      {open && (
        <Sheet title="Stop play on every phone?" onClose={() => setOpen(false)}>
          <p>Every screen turns red and shows your message. The clock stops, and nothing works until you resume.</p>
          <div className="field"><label htmlFor="emergency">Message (optional)</label><input id="emergency" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="Stop where you are. Wait for instructions." /></div>
          <Button kind="danger" onClick={async () => { if (await command({ type: 'emergency', message: text })) setOpen(false); }}>Stop now</Button>
        </Sheet>
      )}
    </>
  );
}

function Login() {
  const login = useHost((s) => s.login);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await login(password); } catch (x) { setError((x as Error).message); setPassword(''); }
    setBusy(false);
  };
  return (
    <main className="login">
      <h1>Game Master</h1>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <div className="field"><label htmlFor="password">Host password</label><input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <Button type="submit" kind="main" busy={busy}>Sign in</Button>
      </form>
      <p className="small soft">It is the HOST_PASSWORD setting, or the one printed in the server window. Players join from the <a href="/">main page</a>.</p>
    </main>
  );
}
