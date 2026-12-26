import { ORDERS, ORDER_INFO, ROLE_INFO, SHOOTER } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { ReactNode } from 'react';
import type { CampusView, PlayerView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { Button, Countdown, Meter } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { RoleBadge } from '../ui/role-art.tsx';
import { ClueList } from './hunt.tsx';
import { AnswerForm } from './missions.tsx';
import { send } from './store.ts';

/** Each role's own controls. A teammate standing in for a missing player gets that player's panel too. */
export function Desk({ view, campus }: { view: PlayerView; campus: CampusView }) {
  const { me, squad, match } = view;
  if (match.status === 'deploy') return null;
  const mine = (role: Role) => me.role === role || squad.absent.includes(role);
  return (
    <>
      {mine('gunner') && <Panel role="gunner" view={view}><Command view={view} /></Panel>}
      {mine('scout') && <Panel role="scout" view={view}><Intel view={view} campus={campus} /></Panel>}
      {me.role === 'decoder' && <Panel role="decoder" view={view}><Hacker view={view} /></Panel>}
      {mine('medic') && <Panel role="medic" view={view}><Recovery view={view} /></Panel>}
    </>
  );
}

function Panel({ role, view, children }: { role: Role; view: PlayerView; children: ReactNode }) {
  return (
    <section className={`desk role-${role}`}>
      <header><RoleBadge role={role} size={40} /><div><h3>{ROLE_INFO[role].name}</h3><p className="small soft">{view.me.role === role ? ROLE_INFO[role].category : 'Standing in while this player is away'}</p></div></header>
      {children}
    </section>
  );
}

function Command({ view }: { view: PlayerView }) {
  const { progress, squad, me, match } = view;
  return (
    <>
      {progress && (
        <dl className="tally">
          <div><dt>Missions done</dt><dd>{progress.done}</dd></div>
          <div><dt>Running</dt><dd>{progress.active}</dd></div>
          <div><dt>{match.config.hunt ? 'QR codes found' : 'Stations found'}</dt><dd>{progress.visited}</dd></div>
        </dl>
      )}
      <div className="orders">
        {ORDERS.filter((o) => (o !== 'target' || squad.marked) && (o !== 'regroup' || me.presence)).map((o) => (
          <Button key={o} onClick={() => send({ type: 'order', order: o })}>{ORDER_INFO[o]}</Button>
        ))}
      </div>
      <p className="small soft">An order shows on every phone in your squad. When a puzzle is open, you can also spend {match.config.points.hint} points on a hint in Missions.</p>
      {match.config.shooter && me.role === SHOOTER && <p className="small soft">You also carry the only weapon. Use Aim below.</p>}
    </>
  );
}

function Intel({ view, campus }: { view: PlayerView; campus: CampusView }) {
  const { me, squad, stations, match } = view;
  const now = useMatchNow();
  const where = new Map(campus.buildings.flatMap((b) => b.floors.flatMap((f) => f.zones.map((z) => [z.id, `${b.name}, ${f.name}, ${z.name}`] as const))));
  const targets = stations
    .filter((s) => s.open && s.missions?.some((m) => !m.done))
    .map((s) => ({ ...s, at: s.spot ?? campus.stations.filter((c) => c.id === s.id).map((c) => ({ label: c.label, where: where.get(c.zoneId) ?? '' }))[0], points: s.missions!.reduce((n, m) => n + (m.done ? 0 : m.points), 0) }))
    .filter((s) => s.at)
    .sort((a, b) => Number(b.id === squad.marked) - Number(a.id === squad.marked) || b.points - a.points);
  return (
    <>
      {me.role === 'scout' && (
        <Button className="role-button role-scout" disabled={me.pulseAt > now} onClick={() => send({ type: 'pulse' })}><Icon name="pulse" />{me.pulseAt > now ? <>Pulse ready in <Countdown to={me.pulseAt} /></> : match.config.hunt ? 'Find a hidden QR code' : 'Pulse for rivals'}</Button>
      )}
      {match.config.hunt && <p className="small soft">{squad.unfound ? `${squad.unfound} open QR codes are still hidden. Each pulse gives a clue to the nearest one.` : 'Your squad has found every open QR code.'}</p>}
      <ClueList view={view} />
      <p className="small soft">{targets.length ? 'Missions still open for your squad. Mark one and everyone sees it.' : 'No open missions right now.'}</p>
      <ul className="targets">
        {targets.slice(0, 8).map((t) => (
          <li key={t.id}>
            <span className="grow"><strong>{t.at!.label}</strong><span className="small soft">{t.at!.where}. {t.missions!.filter((m) => !m.done).length} open, up to {t.points} points{t.full && '. Crowded right now'}</span>{t.spot && (t.spot.landmark || t.spot.approach) && <span className="small">{[t.spot.landmark, t.spot.approach].filter(Boolean).join('. ')}</span>}</span>
            <MarkButton view={view} stationId={t.id} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function MarkButton({ view, stationId }: { view: PlayerView; stationId: string }) {
  const { me, squad, match, stations } = view;
  if (match.status === 'deploy' || (me.role !== 'scout' && !squad.absent.includes('scout')) || !(stations.find((s) => s.id === stationId)?.open || squad.clues.some((c) => c.stationId === stationId))) return null;
  const marked = squad.marked === stationId;
  return <Button className={marked ? '' : 'role-button role-scout'} onClick={() => send({ type: 'mark', stationId: marked ? null : stationId })}>{marked ? 'Clear target' : 'Mark target'}</Button>;
}

function Hacker({ view }: { view: PlayerView }) {
  const { me, squad } = view;
  const now = useMatchNow();
  const keys = squad.items.find((i) => i.kind === 'cipherkey')?.count ?? 0;
  return (
    <>
      <dl className="tally">
        <div><dt>Lock override</dt><dd>{me.skillAt > now ? <Countdown to={me.skillAt} /> : 'Ready'}</dd></div>
        <div><dt>Cipher keys</dt><dd>{keys}</dd></div>
        <div><dt>Puzzles running</dt><dd>{view.missions.filter((m) => m.status === 'active' && m.type !== 'relay').length}</dd></div>
      </dl>
      <p className="small soft">After a wrong answer the squad has to wait. Your override opens the lock again at once. The button appears beside the locked puzzle in Missions.</p>
    </>
  );
}

function Recovery({ view }: { view: PlayerView }) {
  const { support, squad, match, me } = view;
  const now = useMatchNow();
  const max = squad.members.length * match.config.maxHp;
  const total = squad.members.reduce((n, m) => n + m.hp, 0);
  const kits = squad.items.find((i) => i.kind === 'medkit')?.count ?? 0;
  if (!support) return null;
  return (
    <>
      <div className="stack tight">
        <span className="row apart"><strong>Squad health</strong><span className="tabular">{total} of {max}</span></span>
        <Meter value={total} max={max} label="Squad health" tone={total <= max / 4 ? 'low' : total <= max / 2 ? 'mid' : ''} />
        <span className="small soft">{kits} {kits === 1 ? 'medkit' : 'medkits'} in the squad’s supplies.</span>
      </div>
      {support.prompt ? (
        <>
          <p className="prompt">{support.prompt}</p>
          <AnswerForm lockedUntil={support.retryAt} onAnswer={(answer) => send({ type: 'support.submit', answer })} />
          <p className="small soft">Everyone in your squad checked in beside you gets up to {match.config.supportHeal} HP.</p>
        </>
      ) : (
        <>
          <Button className="role-button role-medic" disabled={support.readyAt > now || !me.presence} onClick={() => send({ type: 'support.start' })}>
            <Icon name="medic" />{support.readyAt > now ? <>Recovery mission in <Countdown to={support.readyAt} /></> : 'Start a recovery mission'}
          </Button>
          <p className="small soft">{me.presence ? `Solve a puzzle to give everyone beside you ${match.config.supportHeal} HP and find a medkit.` : 'Check in at a station first.'}</p>
        </>
      )}
    </>
  );
}
