import type { ReactNode } from 'react';
import type { PlayerView } from '../../shared/protocol.ts';
import { Countdown, Meter } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { RoleFigure } from '../ui/role-art.tsx';

/* What lies over the map in both kinds of game: the squad's health, and the signs along the bottom. */

export function Mates({ view }: { view: PlayerView }) {
  const { squad, me, match } = view;
  return (
    <ul className="mates" aria-label="Your squad">
      {squad.members.filter((m) => m.id !== me.id).map((m) => (
        <li key={m.id} className={`role-${m.role} ${m.hp <= 0 ? 'down' : ''} ${m.online ? '' : 'off'}`}>
          <span className="face-crop"><RoleFigure role={m.role} /></span>
          <span className="grow"><b>{m.name}</b><Meter value={m.hp} max={match.config.maxHp} label={`${m.name}’s health`} tone={m.shield > 0 ? 'shielded' : m.hp <= 25 ? 'low' : m.hp <= 50 ? 'mid' : ''} /></span>
        </li>
      ))}
    </ul>
  );
}

/** `find` gives a station's name and place. Signs can be tapped only where `onShow` can bring the station into view. */
export function Signs({ view, find, onShow, children }: {
  view: PlayerView; find: (stationId: string) => { label: string; place: string } | undefined; onShow?: (stationId: string) => void; children?: ReactNode;
}) {
  const { squad, me, match, drops, stations } = view;
  const spawning = match.status === 'deploy';
  const spawn = squad.spawnId ? find(squad.spawnId) : undefined;
  const deployed = squad.members.find((m) => m.id === me.id)?.deployed;
  const marked = !spawning && squad.marked ? squad.marked : null;
  const target = marked && stations.find((s) => s.id === marked)?.open ? find(marked) : undefined;
  const sign = (key: string, className: string, stationId: string, body: ReactNode) => (onShow
    ? <button key={key} type="button" className={`sign ${className}`} onClick={() => onShow(stationId)}>{body}</button>
    : <p key={key} className={`sign ${className}`}>{body}</p>);
  return (
    <div className="map-feet">
      {view.signals !== null && view.signals > 0 && <p className="chip rival">{view.signals} rival{view.signals === 1 ? ' is' : 's are'} checked in here</p>}
      {match.sampleCampus && <p className="chip">Sample campus. Not a real place.</p>}
      {spawning && spawn && (
        <section className="sign">
          <Icon name={deployed ? 'check' : 'map'} size={34} />
          <div><p>{deployed ? 'You are in position' : 'Walk to your spawn, your first circle'}</p><h2>{spawn.label}</h2><p>{spawn.place}</p></div>
        </section>
      )}
      {squad.clues.filter((c) => c.stationId === marked).map((c) => (
        <p key={c.stationId} className="sign mark-sign role-scout"><Icon name="scout" size={30} /><span><strong>Target: QR {c.number}</strong><span className="small">{c.where}. {c.text}</span></span></p>
      ))}
      {marked && target && sign('target', 'mark-sign role-scout', marked, <><Icon name="scout" size={30} /><span><strong>Target: {target.label}</strong><span className="small">{target.place}</span></span></>)}
      {drops.filter((d) => !d.claimed).map((d) => {
        const place = find(d.stationId)?.place;
        return sign(d.id, 'drop-sign', d.stationId, <><Icon name="drop" size={30} /><span><strong>Supply drop: {d.label}</strong><span className="small">{place && `${place}. `}{d.left} left, gone in <Countdown to={d.until} /></span></span></>);
      })}
      {children}
    </div>
  );
}
