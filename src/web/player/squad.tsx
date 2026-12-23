import { useState } from 'react';
import type { FormEvent } from 'react';
import { ITEM_INFO, ROLE_INFO } from '../../shared/constants.ts';
import type { ItemKind } from '../../shared/constants.ts';
import type { CampusView, MemberView, PlayerView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { isMuted, setMuted } from '../lib/feedback.ts';
import { Button, Countdown, Meter, Sheet } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { Desk } from './desk.tsx';
import { squadNumber } from '../lib/names.ts';
import { send, useStore } from './store.ts';

export function SquadTab({ view, campus }: { view: PlayerView; campus: CampusView }) {
  const { squad, me, match } = view;
  const [using, setUsing] = useState<ItemKind | null>(null);
  const use = async (item: ItemKind, targetId?: string) => { if (await send({ type: 'item', item, targetId })) setUsing(null); };
  const allowed = (item: ItemKind) => { const { role } = ITEM_INFO[item]; return !role || role === me.role || squad.absent.includes(role); };
  return (
    <div className="stack loose">
      <header className="squad-title"><p className="squad-number">{squadNumber(squad.number)}</p><h2>{squad.name}</h2></header>
      <ul className="roster">{squad.members.map((m) => <Member key={m.id} m={m} view={view} />)}</ul>
      <Desk view={view} campus={campus} />
      <section className="stack">
        <h3>Supplies</h3>
        {squad.items.length === 0 ? <p className="soft">Nothing yet. New stations and supply drops hold items for the whole squad.</p> : (
          <ul className="items">
            {squad.items.map(({ kind, count }) => (
              <li key={kind}>
                <Icon name={kind} size={26} />
                <span className="grow"><strong>{ITEM_INFO[kind].name}{count > 1 && ` ×${count}`}</strong><span className="small soft">{ITEM_INFO[kind].use}</span></span>
                <Button disabled={!allowed(kind) || match.status === 'deploy'} onClick={() => (ITEM_INFO[kind].targeted ? setUsing(kind) : use(kind))}>{allowed(kind) ? 'Use' : ROLE_INFO[ITEM_INFO[kind].role!].name}</Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Settings view={view} />
      {using && (
        <Sheet title={`Who gets the ${ITEM_INFO[using].name.toLowerCase()}?`} onClose={() => setUsing(null)}>
          {squad.members.map((m) => (
            <Button key={m.id} disabled={m.hp === 0 || !m.here} onClick={() => use(using, m.id)}>{m.id === me.id ? 'Me' : m.name} · {m.hp === 0 ? 'knocked out' : m.here ? `${m.hp} HP` : 'not at this station'}</Button>
          ))}
        </Sheet>
      )}
    </div>
  );
}

function Member({ m, view }: { m: MemberView; view: PlayerView }) {
  const { me, match } = view;
  const now = useMatchNow();
  const down = m.recoverAt !== null;
  const status = down ? <>Knocked out, back in <Countdown to={m.recoverAt!} /></> : !m.online ? 'Offline' : match.status === 'deploy' ? (m.deployed ? 'In position' : 'On the way') : m.station ?? 'On the move';
  const canTreat = me.role === 'medic' && m.here && match.status !== 'deploy' && (down ? m.id !== me.id : m.hp < match.config.maxHp);
  const readyAt = down ? me.reviveAt : me.skillAt;
  return (
    <li className={`role-${m.role}`}>
      <span className="role-mark"><Icon name={m.role} /></span>
      <div className="grow stack tight">
        <span className="role-name">{ROLE_INFO[m.role].name}</span>
        <span className="row apart"><strong>{m.name}{m.id === me.id && ' (you)'}</strong><span className="tabular">{m.hp} HP</span></span>
        <Meter value={m.hp} max={match.config.maxHp} label={`${m.name}’s health`} tone={m.shield > 0 ? 'shielded' : m.hp <= 25 ? 'low' : m.hp <= 50 ? 'mid' : ''} />
        <span className="small soft">{status}</span>
      </div>
      {canTreat && (
        <Button kind="main" disabled={readyAt > now} onClick={() => send({ type: down ? 'revive' : 'heal', targetId: m.id })}>{readyAt > now ? <Countdown to={readyAt} /> : down ? 'Revive' : 'Heal'}</Button>
      )}
    </li>
  );
}

function Settings({ view }: { view: PlayerView }) {
  const { log, toast } = useStore();
  const [muted, setMutedState] = useState(isMuted());
  const [location, setLocation] = useState(localStorage.getItem('os.location') === '1');
  const [reporting, setReporting] = useState(false);
  const [message, setMessage] = useState('');
  const toggleLocation = (on: boolean) => {
    if (!on) { localStorage.removeItem('os.location'); setLocation(false); return; }
    navigator.geolocation.getCurrentPosition(
      () => { localStorage.setItem('os.location', '1'); setLocation(true); },
      () => toast('Your phone did not allow location. The game works without it', 'warn'), { timeout: 10_000 },
    );
  };
  const report = async (e: FormEvent) => {
    e.preventDefault();
    if (await send({ type: 'hazard', message })) { setMessage(''); setReporting(false); toast('The Game Master has been told', 'good'); }
  };
  return (
    <section className="stack">
      <h3>Safety and settings</h3>
      <Button kind="danger" onClick={() => setReporting(true)}><Icon name="warning" />Report a safety problem</Button>
      <label className="check"><input type="checkbox" checked={!muted} onChange={(e) => { setMuted(!e.target.checked); setMutedState(!e.target.checked); }} />Sound effects</label>
      <label className="check"><input type="checkbox" checked={location} onChange={(e) => toggleLocation(e.target.checked)} />Share location when scanning outdoors</label>
      <p className="small soft">Optional. It is sent only when you scan, checked once against the station, and not stored.</p>
      <details><summary>What has happened</summary><ul className="log">{log.map((n) => <li key={n.id}>{n.text}</li>)}</ul></details>
      <p className="small soft">Match {view.match.code}. Squad code {view.squad.code}.</p>
      {reporting && (
        <Sheet title="Report a safety problem" onClose={() => setReporting(false)}>
          <p>This goes straight to the Game Master. If someone is hurt or in danger, call site security or emergency services first.</p>
          <form className="stack" onSubmit={(e) => void report(e)}>
            <label htmlFor="hazard">What is wrong, and where?</label>
            <textarea id="hazard" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={200} minLength={3} required />
            <Button type="submit" kind="danger">Send report</Button>
          </form>
        </Sheet>
      )}
    </section>
  );
}
