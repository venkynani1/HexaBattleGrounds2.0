import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ROLE_INFO, SHOOTER, WORLD_EVENT_INFO } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { CampusView, PlayerView, SpecialView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { Button, Countdown, Meter } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import type { IconName } from '../ui/icons.tsx';
import { RoleFigure } from '../ui/role-art.tsx';
import { Badge } from './badge.tsx';
import { CampusMap } from './campus-map.tsx';
import { LocationGate, RivalList } from './hunt.tsx';
import { LocationMap } from './location-map.tsx';
import { currentPosition } from './location.ts';
import { Missions } from './missions.tsx';
import { Scanner } from '../ui/scanner.tsx';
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

export function Game({ view, campus }: { view: PlayerView; campus: CampusView }) {
  const { match, squad } = view;
  const [tab, setTab] = useState<Tab>('map');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const close = useCallback(() => setOverlay(null), []);
  const special = view.specials.find((ev) => ev.running && ev.forUs && !ev.won);
  const openMissions = view.missions.filter((m) => m.status !== 'done').length;
  // A board needs the whole screen. Someone who has yet to check in there still needs the Scan button.
  const solving = tab === 'missions' && (view.missions.some((m) => m.status === 'active' && m.here && m.type !== 'relay') || Boolean(view.core?.here && view.core.stage !== 'captured'));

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
    <div className={`game ${match.status} on-${tab} ${solving ? 'solving' : ''}`}>
      <TopBar view={view} />
      <Alerts view={view} onMissions={() => setTab('missions')} special={tab === 'missions' ? undefined : special} />
      {tab === 'map' ? (
        <main className="battlefield">
          {match.config.hunt ? <LocationMap view={view} /> : <CampusMap view={view} campus={campus} />}
          {view.me.mustShare && !view.me.sharing && <div className="gate-cover"><LocationGate view={view} /></div>}
        </main>
      ) : (
        <main className="tab-body">
          {view.me.mustShare && <LocationGate view={view} />}
          {tab === 'missions' && <Missions view={view} onScan={() => setOverlay('scan')} onMap={() => setTab('map')} />}
          {tab === 'squad' && <SquadTab view={view} campus={campus} />}
          {tab === 'scores' && <div className="stack loose"><h2>Leaderboard</h2><Board mine={squad.id} />{match.config.hunt && <RivalList view={view} />}</div>}
        </main>
      )}
      <div className="dock">
        <div className="actions">
          <Vitals view={view} />
          {match.config.shooter && <Orb name="Badge" label="Show my target badge" icon="badge" small onClick={() => setOverlay('badge')} />}
          <RoleAction view={view} onShoot={() => setOverlay('shoot')} onSquad={() => setTab('squad')} onMissions={() => setTab('missions')} />
          <Orb name="Scan" icon="scan" big onClick={() => setOverlay('scan')} />
        </div>
        <nav aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              <Icon name={t.icon} size={26} />{t.name}
              {t.id === 'missions' && openMissions > 0 && <span className="count" aria-label={`${openMissions} open`}>{openMissions}</span>}
            </button>
          ))}
        </nav>
      </div>
      {overlay === 'scan' && <Scanner title="Scan a station" hint="Point at the station’s QR code." manualLabel="Code printed on the station poster" onCode={scan} onClose={() => setOverlay(null)} />}
      {overlay === 'shoot' && <Shooter view={view} onClose={close} />}
      {overlay === 'badge' && <Badge view={view} onClose={() => setOverlay(null)} />}
    </div>
  );
}

/** A round thumb button. `cooling` runs from 1, just used, to 0, ready. */
function Orb({ name, label, icon, onClick, disabled, big, small, role, cooling, children }: {
  name: string; label?: string; icon: IconName; onClick: () => unknown; disabled?: boolean; big?: boolean; small?: boolean; role?: Role; cooling?: number; children?: ReactNode;
}) {
  return (
    <Button className={`orb ${big ? 'big' : small ? 'small-orb' : ''} ${role ? `role-${role}` : ''}`} style={cooling ? { '--cool': `${cooling * 360}deg` } as CSSProperties : undefined} onClick={onClick} disabled={disabled} aria-label={label}>
      <Icon name={icon} size={big ? 38 : small ? 22 : 28} /><span>{children ?? name}</span>
    </Button>
  );
}

const PULSE_MS = 90_000;

function RoleAction({ view, onShoot, onSquad, onMissions }: { view: PlayerView; onShoot: () => void; onSquad: () => void; onMissions: () => void }) {
  const { me, match } = view;
  const now = useMatchNow();
  if (match.config.shooter && me.role === SHOOTER) return <Orb name="Aim" icon="aim" role={me.role} onClick={onShoot} disabled={match.status === 'deploy'} />;
  switch (me.role) {
    case 'gunner': return <Orb name="Command" icon="gunner" role="gunner" onClick={onSquad} />;
    case 'scout': return (
      <Orb name={match.config.hunt ? 'Find QR' : 'Pulse'} icon="pulse" role="scout" disabled={me.pulseAt > now || match.status === 'deploy'} cooling={Math.min(1, Math.max(0, me.pulseAt - now) / PULSE_MS)} onClick={() => send({ type: 'pulse' })}>
        {me.pulseAt > now ? <Countdown to={me.pulseAt} /> : undefined}
      </Orb>
    );
    case 'decoder': return <Orb name="Decode" icon="decoder" role="decoder" onClick={onMissions} />;
    case 'medic': return <Orb name="Treat" icon="medic" role="medic" onClick={onSquad} />;
  }
}

function Vitals({ view }: { view: PlayerView }) {
  const { me, match } = view;
  return (
    <section className={`vitals role-${me.role}`}>
      <span className="face-crop"><RoleFigure role={me.role} /></span>
      <div className="grow">
        <p className="row apart"><b className="role-name">{ROLE_INFO[me.role].name}</b><span>{me.shield > 0 && <Icon name="shield" size={18} label="Shielded" />}<strong className="tabular">{me.hp}</strong></span></p>
        <Meter value={me.hp} max={match.config.maxHp} label="Health" tone={me.shield > 0 ? 'shielded' : me.hp <= 25 ? 'low' : me.hp <= 50 ? 'mid' : ''} />
        <p className={`where ${me.presence ? 'in' : ''}`}>{me.presence ? <><strong>{me.presence.label}</strong> <Countdown to={me.presence.until} /></> : 'Not checked in'}</p>
      </div>
    </section>
  );
}

function TopBar({ view }: { view: PlayerView }) {
  const { match, squad } = view;
  const rank = useStore((s) => s.board.find((r) => r.squadId === squad.id)?.rank);
  const phase = match.status === 'deploy' ? { name: 'Deploy', to: match.liveAt } : match.status === 'finale' ? { name: 'Finale', to: match.endAt } : { name: 'Live', to: match.finaleAt };
  const { pass } = squad;
  return (
    <header className="topbar">
      <div className="team"><b>{squad.name}</b><span>{rank ? `Rank ${rank}` : 'Unranked'}</span></div>
      <div className="phase"><span>{phase.name}</span><strong><Countdown to={phase.to} /></strong></div>
      <div className="score"><strong className="tabular">{squad.score}</strong><span>points</span></div>
      {pass && (
        <div className={`pips ${pass.code || pass.scanned ? 'full' : ''}`} role="meter" aria-label="QR codes solved" aria-valuenow={pass.solved + pass.credits} aria-valuemin={0} aria-valuemax={pass.needed}>
          <span>{pass.scanned ? 'In the final' : pass.code ? 'Pass ready' : 'Pass'}</span>
          {pass.needed <= 12 ? Array.from({ length: pass.needed }, (_, i) => <i key={i} className={i < pass.solved ? 'on' : i < pass.solved + pass.credits ? 'on made-up' : ''} />) : <b>{pass.solved + pass.credits} of {pass.needed}</b>}
        </div>
      )}
    </header>
  );
}

function Alerts({ view, special, onMissions }: { view: PlayerView; special?: SpecialView; onMissions: () => void }) {
  const { match, me, squad, events } = view;
  const now = useMatchNow();
  return (
    <div className="alerts">
      {squad.wave && now < squad.wave.from && <p className="alert-line event-line"><strong>Group {squad.wave.number} of {squad.wave.of}: wait here.</strong> Walk to your spawn in <Countdown to={squad.wave.from} />. This keeps the paths clear.</p>}
      {squad.members.filter((m) => m.canHelp).map((m) => <p key={m.id} className="alert-line help-line"><Icon name="medic" size={20} /><span className="grow">{m.name} is down here{m.helpers.length > 0 && `, ${m.helpers.length} of 2 helping`}</span><button type="button" onClick={() => void send({ type: 'help', targetId: m.id })}>Help up</button></p>)}
      {me.presence?.full && <p className="alert-line event-line">It is crowded here.{match.config.shooter && ' Shooting is off.'} Step aside, or try another QR code.</p>}
      {me.presence?.quietUntil && <p className="alert-line event-line"><strong>No shooting here</strong> for <Countdown to={me.presence.quietUntil} /></p>}
      {special && <p className="alert-line special-line"><Icon name="star" size={20} /><span className="grow"><strong>{special.name}</strong> +{special.points}, <Countdown to={special.until} /> left</span><button type="button" onClick={onMissions}>Open</button></p>}
      {me.zoneHitAt !== null && <p className="alert-line zone-line" role="alert"><Icon name="warning" size={26} /><span><strong>Outside the zone</strong> −{match.config.zoneDamage} HP in <Countdown to={me.zoneHitAt} />. Walk to an open zone and scan there.</span></p>}
      {match.nextRing?.warned && <p className="alert-line ring-line"><Icon name="warning" size={20} />Zone shrinks in <Countdown to={match.nextRing.at} />{view.closing.length > 0 && <> QR {view.closing.join(', ')} will close.</>}</p>}
      {squad.order && now < squad.order.at + ORDER_SHOWN_MS && <p className="alert-line order-line"><Icon name="gunner" size={20} />{squad.order.by}: {squad.order.text}</p>}
      {events.filter((e) => e.kind !== 'broadcast').map((e) => <p key={e.id} className="alert-line event-line"><strong>{WORLD_EVENT_INFO[e.kind].name}</strong> {e.text} <Countdown to={e.until} /></p>)}
    </div>
  );
}
