import { useState } from 'react';
import { ROLE_INFO, ROLES } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { HostPlayerView, HostView } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { formatTime } from '../lib/clock.ts';
import { Button, Countdown, Qr, Sheet } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { usePhoto } from '../lib/photo.ts';
import { ConfirmButton } from './confirm.tsx';
import { agoText, isRunning, isStalled, silentFor } from './dashboard.tsx';
import { squadNumber } from '../lib/names.ts';
import { GivePass } from './passes.tsx';
import { act, command, useHost } from './store.ts';

type Filter = 'all' | 'attention' | 'offline' | 'unready' | 'location' | 'down' | 'pass';
const FILTERS: { id: Filter; name: string; when: (view: HostView) => boolean }[] = [
  { id: 'all', name: 'All', when: () => true },
  { id: 'attention', name: 'At risk or stuck', when: isRunning },
  { id: 'unready', name: 'Not ready', when: (v) => v.match.status === 'lobby' && !v.match.config.practice },
  { id: 'offline', name: 'Offline', when: () => true },
  { id: 'location', name: 'No location', when: (v) => v.match.config.hunt },
  { id: 'down', name: 'Knocked out', when: isRunning },
  { id: 'pass', name: 'Has a pass', when: (v) => v.match.config.hunt && isRunning(v) },
];
type SquadRow = HostView['squads'][number];

function matches(filter: Filter, s: SquadRow, members: HostPlayerView[], view: HostView): boolean {
  switch (filter) {
    case 'all': return true;
    case 'attention': return s.outlook.state === 'risk' || (s.outlook.state === 'impossible' && view.match.status === 'live') || isStalled(s.id, view);
    case 'unready': return members.some((p) => p.issues.length > 0);
    case 'offline': return members.some((p) => !p.online);
    case 'location': return members.some((p) => !p.sharing);
    case 'down': return members.some((p) => p.hp === 0);
    case 'pass': return s.pass !== 'none';
  }
}

export function Squads({ view, open, onOpen }: { view: HostView; open: string | null; onOpen: (id: string | null) => void }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [scoring, setScoring] = useState<string | null>(null);
  const [giving, setGiving] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const player = view.players.find((p) => p.id === chosen);
  const find = (id: string | null) => view.squads.find((s) => s.id === id);
  const [squad, lucky, shown] = [find(scoring), find(giving), find(open)];
  if (view.squads.length === 0) return <div className="stack"><h1>Squads</h1><p className="soft">No one has joined yet. The match code is {view.match.code}.</p></div>;
  const team = (id: string) => view.players.filter((p) => p.squadId === id);
  const word = query.trim().toLowerCase();
  const rows = view.squads.filter((s) => matches(filter, s, team(s.id), view) && (!word || [s.name, s.code, String(s.number), ...team(s.id).map((p) => p.name)].some((t) => t.toLowerCase().includes(word))));
  return (
    <div className="stack loose">
      <header className="row wrap apart"><h1>Squads</h1><input className="search" aria-label="Find a squad or player" placeholder="Find a squad or player" value={query} onChange={(e) => setQuery(e.target.value)} /></header>
      <div className="row wrap chips" role="group" aria-label="Show">{FILTERS.filter((f) => f.when(view)).map((f) => <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.name} <b>{view.squads.filter((s) => matches(f.id, s, team(s.id), view)).length}</b></button>)}</div>
      {rows.length === 0 && <p className="soft">No squad fits that.</p>}
      <div className="squad-grid">
        {rows.map((s) => (
          <section key={s.id} className="squad-card">
            <header className="row apart"><div><p className="squad-number">{squadNumber(s.number)}</p><h3><button type="button" className="link" onClick={() => onOpen(s.id)}>{s.name}</button></h3></div><button type="button" className="link tabular" onClick={() => setScoring(s.id)} aria-label={`Adjust score of ${s.name}`}>{s.score} pts</button></header>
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
                        <span className="grow"><span className="role-name">{ROLE_INFO[r].name}</span> {p.name}<span className="small soft"> {!p.online ? 'offline' : view.match.status === 'lobby' ? (p.ready ? 'ready' : view.match.config.hunt && !p.sharing && !p.excused ? 'location off' : p.issues[0]?.text.toLowerCase() ?? '') : p.station ?? ''}</span></span>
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
      {shown && <SquadDrawer s={shown} view={view} onClose={() => onOpen(null)} onPlayer={setChosen} onScore={() => setScoring(shown.id)} onPass={() => setGiving(shown.id)} />}
      {player && <PlayerSheet p={player} view={view} onClose={() => setChosen(null)} />}
      {squad && <ScoreSheet squad={squad} onClose={() => setScoring(null)} />}
      {lucky && <GivePass squad={lucky} needed={view.match.config.passQrs} onClose={() => setGiving(null)} />}
    </div>
  );
}

const PASS_FROM = { earned: 'Earned with different QR codes', catchup: 'Earned with the help of catch-ups', host: 'Given by you' };

/** Everything about one squad: how it stands with its pass, what it is solving, and the state of each phone. */
function SquadDrawer({ s, view, onClose, onPlayer, onScore, onPass }: { s: SquadRow; view: HostView; onClose: () => void; onPlayer: (id: string) => void; onScore: () => void; onPass: () => void }) {
  const { match, clock } = view;
  const o = s.outlook;
  const members = view.players.filter((p) => p.squadId === s.id);
  return (
    <Sheet wide title={`${squadNumber(s.number)} · ${s.name}`} onClose={onClose}>
      <dl className="pulse">
        <div><dt>Points</dt><dd>{s.score}</dd></div><div><dt>Missions solved</dt><dd>{s.missionsDone}</dd></div>
        {match.config.hunt && <div><dt>Towards the pass</dt><dd>{o.solved + o.credits} of {o.needed}</dd></div>}
        <div><dt>Items</dt><dd>{s.items}</dd></div>
      </dl>
      {match.config.hunt && (
        <p>{s.passSource ? `${PASS_FROM[s.passSource]}${s.passReason ? `: ${s.passReason}` : ''}. ${s.pass === 'scanned' ? 'Scanned.' : 'Not scanned yet.'}` : o.state === 'none' ? 'The match has not started.' : `${o.solved} different QR codes solved, ${o.credits} catch-ups. ${o.remaining} open QR codes left, and time for about ${o.likely}.`}{s.corePoint && ` Their point at the Core: ${s.corePoint}.`}{s.coreStage && ` Final: ${s.coreStage}, ${s.coreSynced} linked.`}</p>
      )}
      {s.spawn && <p className="small soft">Spawn: {s.spawn}, group {s.wave}. Squad code {s.code}.</p>}
      {s.active.length > 0 && <ul className="event-list">{s.active.map((m) => <li key={`${m.title}${m.startedAt}`} className="running"><p><strong>{m.title}</strong> at {m.station || 'no station'}. Started {formatTime(clock.now - m.startedAt)} ago{m.deadline !== null && <>, <Countdown to={m.deadline} /> left</>}. {m.attempts} wrong {m.attempts === 1 ? 'answer' : 'answers'}.</p></li>)}</ul>}
      <div className="scroll"><table className="table">
        <thead><tr><th>Player</th><th>Connection</th><th>Last scan</th><th>Location</th><th>Camera</th><th className="num">HP</th></tr></thead>
        <tbody>{members.map((p) => (
          <tr key={p.id}><td><button type="button" className="link" onClick={() => onPlayer(p.id)}>{p.name}</button> <span className="small soft">{ROLE_INFO[p.role].name}</span></td>
            <td className={p.online ? '' : 'bad'}>{p.online ? 'Online' : `Offline, ${agoText(silentFor(p, view))}`}</td>
            <td>{p.scannedAt === null ? 'None yet' : `${p.station ?? 'Expired'}, ${agoText(Math.max(0, clock.now - p.scannedAt))}`}</td>
            <td>{p.sharing ? 'Shared' : p.excused ? 'QR codes only' : 'Off'}{p.outside && ', outside'}</td>
            <td>{p.camera === 'ok' ? 'Works' : p.typed ? 'Types codes' : p.camera === 'denied' ? 'Blocked' : p.camera === 'none' ? 'None' : 'Not checked'}</td><td className="num">{p.hp}</td></tr>
        ))}</tbody>
      </table></div>
      <div className="row wrap"><Button onClick={onScore}>Adjust score</Button>{match.config.hunt && s.pass === 'none' && isRunning(view) && !match.challengeAt && <Button onClick={onPass}>Give a pass</Button>}</div>
    </Sheet>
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
      {p.issues.length > 0 && !view.match.config.practice && <ul className="problems">{p.issues.map((i) => <li key={i.key}><strong>{i.text}.</strong> {i.fix}</li>)}</ul>}
      <div className="row wrap"><p className="grow">{p.camera === 'ok' ? 'The camera was checked and works.' : p.camera ? 'The camera does not work on this phone.' : 'The camera has not been checked on this phone.'}{p.typed && ' May type codes instead of scanning.'}{view.match.config.shooter && p.noTarget && ' Does not take part in shooting.'}</p>
        <Button onClick={() => command({ type: 'allowTyping', playerId: p.id, allowed: !p.typed })}>{p.typed ? 'Require a camera again' : 'Let them type codes'}</Button></div>
      {link ? (
        <section className="row wrap relink"><div className="relink-qr"><Qr text={link} label="Sign in on a new phone" /></div><p className="grow">Scan this with the new phone’s camera. It signs {p.name} in there and has already signed the old phone out. Location and camera have to be allowed again there. Show it only to {p.name}.</p></section>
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
