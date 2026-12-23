import { useEffect, useState } from 'react';
import { ROLE_INFO, SHOOTER, WORLD_EVENT_INFO } from '../../shared/constants.ts';
import type { CampusView, PlayerView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { Button, Countdown, Meter } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import type { IconName } from '../ui/icons.tsx';
import { Badge } from './badge.tsx';
import { CampusMap } from './campus-map.tsx';
import { Missions } from './missions.tsx';
import { Scanner } from './scanner.tsx';
import { Board } from './scores.tsx';
import { Shooter } from './shooter.tsx';
import { SquadTab } from './squad.tsx';
import { send, useStore } from './store.ts';

const feedbackNote = (note: string) => useStore.getState().toast(note, 'good');

/** How long an order stays at the top of every phone. */
const ORDER_SHOWN_MS = 60_000;

type Tab = 'map' | 'missions' | 'squad' | 'scores';
type Overlay = 'scan' | 'shoot' | 'badge' | null;
const TABS: { id: Tab; name: string; icon: IconName }[] = [
  { id: 'map', name: 'Map', icon: 'map' }, { id: 'missions', name: 'Missions', icon: 'mission' },
  { id: 'squad', name: 'Squad', icon: 'squad' }, { id: 'scores', name: 'Scores', icon: 'rank' },
];

/** The phone's own position, if the player has switched that on. Asked for only at the moment of a scan. */
function currentPosition(): Promise<{ lat: number; lng: number; accuracyM: number } | undefined> {
  if (localStorage.getItem('os.location') !== '1' || !navigator.geolocation) return Promise.resolve(undefined);
  return new Promise((done) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => done({ lat: coords.latitude, lng: coords.longitude, accuracyM: coords.accuracy }),
      () => done(undefined), { enableHighAccuracy: true, timeout: 4_000, maximumAge: 15_000 },
    );
  });
}

export function Game({ view, campus }: { view: PlayerView; campus: CampusView }) {
  const { match, squad } = view;
  const [tab, setTab] = useState<Tab>('map');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const openMissions = view.missions.filter((m) => m.status !== 'done').length;

  // The finale is the one moment when everyone needs the same screen.
  useEffect(() => { if (match.status === 'finale') setTab('missions'); }, [match.status]);

  const scan = async (code: string) => {
    const position = await currentPosition();
    const done = await send({ type: 'scan', code, position });
    if (!done) return false;
    feedbackNote(done.note);
    setOverlay(null);
    if (match.status !== 'deploy') setTab('missions');
    return true;
  };

  return (
    <div className="game">
      <Hud view={view} />
      <main className="tab-body">
        {tab === 'map' && <CampusMap view={view} campus={campus} />}
        {tab === 'missions' && <Missions view={view} onScan={() => setOverlay('scan')} />}
        {tab === 'squad' && <SquadTab view={view} campus={campus} />}
        {tab === 'scores' && <Board mine={squad.id} />}
      </main>
      <div className="dock">
        <div className="actions">
          <Button kind="main" onClick={() => setOverlay('scan')}><Icon name="scan" />Scan</Button>
          <RoleAction view={view} onShoot={() => setOverlay('shoot')} onSquad={() => setTab('squad')} onMissions={() => setTab('missions')} />
          <Button onClick={() => setOverlay('badge')} aria-label="Show my target badge"><Icon name="badge" /></Button>
        </div>
        <nav aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              <Icon name={t.icon} size={22} />{t.name}
              {t.id === 'missions' && openMissions > 0 && <span className="count" aria-label={`${openMissions} open`}>{openMissions}</span>}
            </button>
          ))}
        </nav>
      </div>
      {overlay === 'scan' && <Scanner title="Scan a station" hint="Point at the station’s QR code." manualLabel="Code printed on the station poster" onCode={scan} onClose={() => setOverlay(null)} />}
      {overlay === 'shoot' && <Shooter view={view} onClose={() => setOverlay(null)} />}
      {overlay === 'badge' && <Badge view={view} onClose={() => setOverlay(null)} />}
    </div>
  );
}

function RoleAction({ view, onShoot, onSquad, onMissions }: { view: PlayerView; onShoot: () => void; onSquad: () => void; onMissions: () => void }) {
  const { me } = view;
  const now = useMatchNow();
  if (me.role === SHOOTER) return <Button className={`role-action role-${me.role}`} onClick={onShoot} disabled={view.match.status === 'deploy'}><Icon name="aim" />Aim</Button>;
  switch (me.role) {
    case 'gunner': return <Button className="role-action role-gunner" onClick={onSquad}><Icon name="gunner" />Command</Button>;
    case 'scout': return (
      <Button className="role-action role-scout" disabled={me.pulseAt > now || view.match.status === 'deploy'} onClick={() => send({ type: 'pulse' })}>
        <Icon name="pulse" />{me.pulseAt > now ? <Countdown to={me.pulseAt} /> : 'Pulse'}
      </Button>
    );
    case 'decoder': return <Button className="role-action role-decoder" onClick={onMissions}><Icon name="decoder" />Decode</Button>;
    case 'medic': return <Button className="role-action role-medic" onClick={onSquad}><Icon name="medic" />Treat</Button>;
  }
}

function Hud({ view }: { view: PlayerView }) {
  const { match, me, squad, events } = view;
  const now = useMatchNow();
  const phase = match.status === 'deploy' ? { name: 'Deploy', to: match.liveAt } : match.status === 'finale' ? { name: 'Finale', to: match.endAt } : { name: 'Live', to: match.finaleAt };
  const running = events.filter((e) => e.kind !== 'broadcast');
  return (
    <header className={`hud ${match.status}`}>
      <div className="row apart">
        <div className="phase"><span>{phase.name}</span><strong><Countdown to={phase.to} /></strong></div>
        <div className={`who role-${me.role}`}><span className="role-mark"><Icon name={me.role} label={ROLE_INFO[me.role].name} /></span><span><b className="role-name">{ROLE_INFO[me.role].name}</b>{squad.name}<strong className="tabular">{squad.score} pts</strong></span></div>
      </div>
      <div className="row vitals">
        <strong className="tabular">{me.hp}</strong>
        <Meter value={me.hp} max={match.config.maxHp} label="Health" tone={me.shield > 0 ? 'shielded' : me.hp <= 25 ? 'low' : me.hp <= 50 ? 'mid' : ''} />
        {me.shield > 0 && <Icon name="shield" label="Shielded" />}
      </div>
      <p className={`where ${me.presence ? 'in' : ''}`}>
        {me.presence ? <>At <strong>{me.presence.label}</strong><span>check-in lasts <Countdown to={me.presence.until} /></span></> : <>Not checked in<span>scan a station</span></>}
      </p>
      {squad.order && now < squad.order.at + ORDER_SHOWN_MS && <p className="alert-line order-line"><Icon name="gunner" size={18} />{squad.order.by}: {squad.order.text}</p>}
      {match.nextRing?.warned && <p className="alert-line"><Icon name="warning" size={18} />Zone shrinks in <Countdown to={match.nextRing.at} />. The map shows what closes.</p>}
      {running.map((e) => <p key={e.id} className="alert-line event-line">{WORLD_EVENT_INFO[e.kind].name}: {e.text} <Countdown to={e.until} /></p>)}
    </header>
  );
}
