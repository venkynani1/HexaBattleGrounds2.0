import { useState } from 'react';
import { ROLE_INFO, ROLES } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { HostPlayerView, HostView } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { Button, Qr, Sheet } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { usePhoto } from '../lib/photo.ts';
import { ConfirmButton } from './confirm.tsx';
import { squadNumber } from '../lib/names.ts';
import { act, command, useHost } from './store.ts';

export function Squads({ view }: { view: HostView }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [scoring, setScoring] = useState<string | null>(null);
  const player = view.players.find((p) => p.id === chosen);
  const squad = view.squads.find((s) => s.id === scoring);
  if (view.squads.length === 0) return <div className="stack"><h1>Squads</h1><p className="soft">No one has joined yet. The match code is {view.match.code}.</p></div>;
  return (
    <div className="stack loose">
      <h1>Squads</h1>
      <div className="squad-grid">
        {view.squads.map((s) => (
          <section key={s.id} className="squad-card">
            <header className="row apart"><div><p className="squad-number">{squadNumber(s.number)}</p><h3>{s.name}</h3></div><button type="button" className="link tabular" onClick={() => setScoring(s.id)} aria-label={`Adjust score of ${s.name}`}>{s.score} pts</button></header>
            {s.photo && <HostPhoto id={s.photo} squad={s} />}
            <p className="small soft">Code {s.code}{s.spawn && `. Spawn: ${s.spawn}`}{s.missionsDone > 0 && `. ${s.missionsDone} missions`}{s.pass !== 'none' && (s.pass === 'scanned' ? '. In the final' : '. Has the pass')}</p>
            <ul>
              {ROLES.map((r) => {
                const p = view.players.find((x) => x.squadId === s.id && x.role === r);
                return (
                  <li key={r} className={`role-${r}`}>
                    {p ? (
                      <button type="button" onClick={() => setChosen(p.id)}>
                        <span className="role-mark small-mark"><Icon name={r} size={15} /></span>
                        <span className="grow"><span className="role-name">{ROLE_INFO[r].name}</span> {p.name}<span className="small soft"> {!p.online ? 'offline' : view.match.status === 'lobby' ? (p.ready ? 'ready' : view.match.config.hunt && !p.sharing && !p.excused ? 'location off' : '') : p.station ?? ''}</span></span>
                        <span className={`tabular ${p.hp === 0 ? 'bad' : ''}`}>{p.hp}</span>
                      </button>
                    ) : <span className="vacant"><span className="role-mark small-mark"><Icon name={r} size={15} /></span><span><span className="role-name">{ROLE_INFO[r].name}</span> open</span></span>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {player && <PlayerSheet p={player} view={view} onClose={() => setChosen(null)} />}
      {squad && <ScoreSheet squad={squad} onClose={() => setScoring(null)} />}
    </div>
  );
}

function HostPhoto({ id, squad }: { id: string; squad: HostView['squads'][number] }) {
  const url = usePhoto(id);
  return (
    <figure className="host-photo">
      {url && <img src={url} alt={`${squad.name}, squad photo`} />}
      <ConfirmButton kind="quiet" label="Remove photo" title={`Remove ${squad.name}’s photo?`} confirm="Remove photo" onConfirm={() => act(() => api('DELETE', `/api/host/photo/${squad.id}`), 'Photo removed')}><p>It is deleted from the server. The squad can take another one before the match starts.</p></ConfirmButton>
    </figure>
  );
}

function PlayerSheet({ p, view, onClose }: { p: HostPlayerView; view: HostView; onClose: () => void }) {
  const [squadId, setSquadId] = useState(p.squadId);
  const [role, setRole] = useState<Role>(p.role);
  const [link, setLink] = useState('');
  const [removing, setRemoving] = useState(false);
  const { publicUrl } = useHost();
  const newPhone = () => act(async () => { const { token } = await api<{ token: string }>('POST', '/api/host/relink', { playerId: p.id }); setLink(`${publicUrl}/#link=${token}`); });
  return (
    <Sheet title={p.name} onClose={onClose}>
      <p>{ROLE_INFO[p.role].name}, {p.hp} HP, {p.online ? 'online' : 'offline'}{p.station && `, at ${p.station}`}{p.badgeNumber && `, printed badge ${p.badgeNumber}`}.</p>
      {view.match.config.hunt && (
        <div className="stack">
          <p>{p.sharing ? 'Shares location.' : p.excused ? 'Plays without sharing location.' : 'Does not share location yet.'}{p.outside && ' Outside the zone right now.'}</p>
          {view.match.config.locationRequired && !p.sharing && <Button onClick={() => command({ type: 'excuseLocation', playerId: p.id, excused: !p.excused })}>{p.excused ? 'Require location again' : 'Let them play without location'}</Button>}
        </div>
      )}
      {link ? (
        <section className="row wrap relink"><div className="relink-qr"><Qr text={link} label="Sign in on a new phone" /></div><p className="grow">Scan this with the new phone’s camera. It signs {p.name} in there and has already signed the old phone out. Show it only to {p.name}.</p></section>
      ) : <Button onClick={newPhone}>Move to a new phone</Button>}
      <div className="row wrap end">
        <div className="field grow"><label htmlFor="to-squad">Squad</label><select id="to-squad" value={squadId} onChange={(e) => setSquadId(e.target.value)}>{view.squads.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div className="field grow"><label htmlFor="to-role">Role</label><select id="to-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_INFO[r].name}</option>)}</select></div>
        <Button disabled={squadId === p.squadId && role === p.role} onClick={() => command({ type: 'movePlayer', playerId: p.id, squadId, role })}>Move</Button>
      </div>
      <div className="row wrap">
        {view.match.status !== 'lobby' && <Button onClick={() => command({ type: 'restorePlayer', playerId: p.id })}>{view.match.config.shooter ? 'Restore health and ammo' : 'Restore health'}</Button>}
        {p.badgeNumber && <Button onClick={() => command({ type: 'releaseBadge', playerId: p.id })}>Unlink badge {p.badgeNumber}</Button>}
        {removing ? <Button kind="danger" onClick={async () => { if (await command({ type: 'kick', playerId: p.id })) onClose(); }}>Yes, remove {p.name}</Button> : <Button kind="quiet" onClick={() => setRemoving(true)}>Remove from match</Button>}
      </div>
    </Sheet>
  );
}

function ScoreSheet({ squad, onClose }: { squad: HostView['squads'][number]; onClose: () => void }) {
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Sheet title={`Adjust ${squad.name}’s score`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void command({ type: 'adjustScore', squadId: squad.id, points: Number(points), reason }).then((ok) => { if (ok) onClose(); }); }}>
        <p>Now on {squad.score}. The squad sees the change and the reason.</p>
        <div className="field"><label htmlFor="points">Points to add, or a minus number to take away</label><input id="points" type="number" min="-1000" max="1000" step="1" value={points} onChange={(e) => setPoints(e.target.value)} required /></div>
        <div className="field"><label htmlFor="reason">Reason</label><input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} minLength={3} maxLength={100} required /></div>
        <Button type="submit" kind="main">Adjust score</Button>
      </form>
    </Sheet>
  );
}
