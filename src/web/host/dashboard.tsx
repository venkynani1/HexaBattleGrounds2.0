import { useState } from 'react';
import type { ReactNode } from 'react';
import { ROLE_INFO } from '../../shared/constants.ts';
import type { HostPlayerView, HostView } from '../../shared/protocol.ts';
import { formatTime } from '../lib/clock.ts';
import { Button, Sheet } from '../ui/common.tsx';
import { command } from './store.ts';

/* What the Game Master has to know at a glance, each with the next thing to do about it. */

/** How long a phone may be silent before somebody should look for its owner. */
const LOST_MS = 30_000;
/** A squad that has scanned nothing for this long may be stuck. */
const STALLED_MS = 8 * 60_000;

export const silentFor = (p: HostPlayerView, view: HostView): number => (p.online ? 0 : p.seenAt === null ? Number.POSITIVE_INFINITY : Math.max(0, view.wall - p.seenAt));
export const agoText = (ms: number): string => (!Number.isFinite(ms) ? 'never seen' : ms < 60_000 ? `${Math.round(ms / 1000)} s ago` : `${Math.round(ms / 60_000)} min ago`);
export const isLost = (p: HostPlayerView, view: HostView): boolean => silentFor(p, view) > LOST_MS;
export const isRunning = (view: HostView): boolean => view.match.status === 'live' || view.match.status === 'finale' || view.match.status === 'deploy';

export function isStalled(squadId: string, view: HostView): boolean {
  if (view.match.status !== 'live') return false;
  const last = Math.max(view.match.liveAt, ...view.players.filter((p) => p.squadId === squadId).map((p) => p.scannedAt ?? 0));
  const busy = view.squads.find((s) => s.id === squadId)?.active.length ?? 0;
  return busy === 0 && view.clock.now - last > STALLED_MS;
}

interface Item { key: string; tone: 'bad' | 'warn' | 'info'; text: ReactNode; next: string; action?: ReactNode }

export function Attention({ view, onSquad, onEvents }: { view: HostView; onSquad: (id: string) => void; onEvents: () => void }) {
  if (!isRunning(view)) return null;
  const { match, clock } = view;
  const items: Item[] = [];
  const lost = view.players.filter((p) => isLost(p, view));
  if (lost.length) items.push({ key: 'lost', tone: 'bad', text: <>{lost.length} {lost.length === 1 ? 'phone is' : 'phones are'} unreachable: {lost.slice(0, 6).map((p) => `${p.name} (${p.station ?? 'no recent scan'}, ${agoText(silentFor(p, view))})`).join(', ')}{lost.length > 6 && ` and ${lost.length - 6} more`}</>, next: 'Send a marshal to the last station, or move them to a new phone under Squads.' });
  for (const s of view.squads) {
    const o = s.outlook;
    if (o.state === 'impossible' && match.status === 'live') items.push({ key: `o${s.id}`, tone: 'bad', text: <><strong>{s.name}</strong> can no longer earn the pass with the open QR codes: {o.solved + o.credits} of {o.needed}, {o.remaining} left</>, next: match.config.catchUp ? 'They see catch-up challenges on their phones. Check that they noticed.' : 'Reopen a station, or give a pass with a reason.', action: <Button className="small" onClick={() => onSquad(s.id)}>Open</Button> });
    else if (o.state === 'risk') items.push({ key: `o${s.id}`, tone: 'warn', text: <><strong>{s.name}</strong> may run out of time: {o.solved + o.credits} of {o.needed}, time for about {o.likely} more</>, next: 'An estimate only. A hint about a quiet QR code nearby helps most.', action: <Button className="small" onClick={() => onSquad(s.id)}>Open</Button> });
    if (isStalled(s.id, view)) items.push({ key: `s${s.id}`, tone: 'warn', text: <><strong>{s.name}</strong> has scanned nothing for a while</>, next: 'Ask them over the marshals whether they are lost.', action: <Button className="small" onClick={() => onSquad(s.id)}>Open</Button> });
  }
  for (const s of view.stations.filter((x) => x.players >= x.capacity && x.players > 0)) items.push({ key: `c${s.id}`, tone: s.players > s.capacity ? 'bad' : 'warn', text: <>QR {s.number}, {s.label}: about {s.players} people, room for {s.capacity}</>, next: 'Counted from scans, so look before you act. Send a marshal, or close the station for a while.', action: <Button className="small" onClick={() => command({ type: 'setCheckpoint', checkpointId: s.id, enabled: false })}>Close it</Button> });
  for (const z of view.crowds.filter((x) => x.players >= x.capacity && x.players > 0)) items.push({ key: `z${z.id}`, tone: z.players > z.capacity ? 'bad' : 'warn', text: <>{z.name}: about {z.players} people, room for {z.capacity}</>, next: 'Send a marshal to spread people out.' });
  if (match.nextRing?.warned) {
    const closing = view.stations.filter((s) => s.open && s.closesAt === match.nextRing!.at);
    const running = closing.flatMap((s) => s.running);
    items.push({ key: 'ring', tone: 'info', text: <>QR {closing.map((s) => s.number).join(', ')} close in {formatTime(match.nextRing.at - clock.now)}</>, next: running.length ? `Still solving there: ${running.join(', ')}. They keep the time that was promised, or the challenge ends without a penalty.` : 'No challenge is running there.' });
  }
  const photos = view.specials.flatMap((x) => x.photos).filter((p) => p.status === 'pending').length;
  if (photos) items.push({ key: 'photos', tone: 'warn', text: <>{photos} {photos === 1 ? 'entry waits' : 'entries wait'} for your judgement</>, next: 'Judge the earliest first. Nobody wins before it is settled.', action: <Button className="small" onClick={onEvents}>Judge</Button> });
  const outside = view.players.filter((p) => p.outside);
  if (outside.length) items.push({ key: 'outside', tone: 'info', text: <>Outside the zone and losing health: {outside.map((p) => p.name).join(', ')}</>, next: 'They have been told where to go.' });
  const order = { bad: 0, warn: 1, info: 2 };
  items.sort((a, b) => order[a.tone] - order[b.tone]);
  return (
    <section className="stack">
      <h3>Needs attention{items.length > 0 && ` (${items.length})`}</h3>
      {items.length === 0 ? <p className="soft">Nothing right now.</p> : <ul className="attention">{items.map((i) => <li key={i.key} className={i.tone}><div className="grow"><p>{i.text}</p><p className="small">{i.next}</p></div>{i.action}</li>)}</ul>}
    </section>
  );
}

/** One line of numbers under the clock. */
export function Pulse({ view }: { view: HostView }) {
  const { players, squads, match } = view;
  const online = players.filter((p) => p.online).length;
  const down = players.filter((p) => p.hp === 0).length;
  const facts: [string, string | number][] = [
    ['Online', `${online} of ${players.length}`], ['Knocked out', down], ['Challenges running', squads.reduce((n, s) => n + s.active.length, 0)],
    ...(match.config.hunt ? [['Passes', `${squads.filter((s) => s.pass !== 'none').length} of ${squads.length}`] as [string, string], ['QR codes only', players.filter((p) => p.excused).length] as [string, number]] : []),
    ['Open stations', view.stations.filter((s) => s.open).length],
  ];
  return <dl className="pulse">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** Who has seen the emergency stop. A phone without a connection never got it, so its owner has to be found. */
export function Acknowledged({ view }: { view: HostView }) {
  if (!view.clock.emergency) return null;
  const waiting = view.players.filter((p) => !p.acked);
  const unreachable = waiting.filter((p) => !p.online);
  const place = (p: HostPlayerView) => `${p.name} (${p.station ?? 'no recent scan'})`;
  return (
    <section className="emergency-panel" role="alert">
      <h2>Emergency stop is on</h2>
      <p>Every phone shows: {view.clock.pauseMessage}</p>
      <p className="ack-count"><strong>{view.players.length - waiting.length} of {view.players.length}</strong> have pressed “I have stopped”.</p>
      {unreachable.length > 0 && <p><strong>Not reached, no connection:</strong> {unreachable.map(place).join(', ')}. Their phones say that they are offline. Send someone to them.</p>}
      {waiting.length > unreachable.length && <p><strong>Reached, not confirmed yet:</strong> {waiting.filter((p) => p.online).map(place).join(', ')}.</p>}
      <p className="small">A phone is not an alarm. Use the marshals, voices and the site’s own procedures as well.</p>
    </section>
  );
}

const FIXES = { location: 'Let them play with QR codes only', scanner: 'Let them type codes' } as const;

/** Before a full match: whose phone is not ready, what helps, and what happens to them otherwise. */
export function Readiness({ view }: { view: HostView }) {
  const { players, squads, match } = view;
  const [all, setAll] = useState(false);
  if (match.config.practice || players.length === 0) return null;
  const waiting = players.filter((p) => p.issues.length > 0);
  const shown = all ? waiting : waiting.slice(0, 12);
  return (
    <section className="stack">
      <h3>Phones: {players.length - waiting.length} of {players.length} ready</h3>
      {waiting.length === 0 ? <p className="good">Every phone is checked and ready.</p> : (
        <ul className="ready-list">
          {shown.map((p) => (
            <li key={p.id}>
              <span className="grow"><strong>{p.name}</strong> <span className="small soft">{squads.find((s) => s.id === p.squadId)?.name}, {ROLE_INFO[p.role].name}</span>
                {p.issues.map((i) => <span key={i.key} className="small issue"><b>{i.text}.</b> {i.fix}</span>)}</span>
              {p.issues.some((i) => i.key === 'location') && <Button className="small" onClick={() => command({ type: 'excuseLocation', playerId: p.id, excused: true })}>{FIXES.location}</Button>}
              {p.issues.some((i) => i.key === 'scanner') && <Button className="small" onClick={() => command({ type: 'allowTyping', playerId: p.id, allowed: true })}>{FIXES.scanner}</Button>}
            </li>
          ))}
        </ul>
      )}
      {waiting.length > shown.length && <button type="button" className="link" onClick={() => setAll(true)}>Show all {waiting.length}</button>}
    </section>
  );
}

/** Starting although some phones are not ready. It needs a reason, and says what will happen to each of them. */
export function OverrideStart({ view, disabled }: { view: HostView; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const waiting = view.players.filter((p) => p.issues.length > 0);
  return (
    <>
      <Button kind="danger" disabled={disabled} onClick={() => setOpen(true)}>Start without {view.unready} {view.unready === 1 ? 'phone' : 'phones'}</Button>
      {open && (
        <Sheet title="Start although not everyone is ready?" onClose={() => setOpen(false)}>
          <ul className="ready-list">{waiting.map((p) => <li key={p.id}><span className="grow"><strong>{p.name}</strong>{p.issues.map((i) => <span key={i.key} className="small issue"><b>{i.text}.</b> {i.fallback}</span>)}</span></li>)}</ul>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void command({ type: 'start', override: reason }).then((ok) => { if (ok) setOpen(false); }); }}>
            <div className="field"><label htmlFor="override">Reason. It goes into the log with every name above</label><input id="override" value={reason} minLength={5} maxLength={200} onChange={(e) => setReason(e.target.value)} required /></div>
            <Button type="submit" kind="danger">Start the match anyway</Button>
          </form>
        </Sheet>
      )}
    </>
  );
}

/** Whether everyone fits, before anybody walks. */
export function Capacity({ view }: { view: HostView }) {
  const { capacity: c, match } = view;
  if (c.squads === 0) return null;
  const more = c.wavesNeeded > c.waves && c.wavesNeeded <= 4;
  return (
    <section className="stack">
      <h3>Room at the spawns</h3>
      <p>{c.people} people in {c.squads} squads. The spawns take {c.squadsPerWave} squads at once{c.waves > 1 && `, and squads walk in ${c.waves} groups`}.</p>
      {[...c.problems, ...c.warnings].length > 0 && <ul className="problems">{[...c.problems, ...c.warnings].map((p) => <li key={p}>{p}</li>)}</ul>}
      {more && match.status === 'lobby' && <Button onClick={() => command({ type: 'config', config: { ...match.config, spawnWaves: c.wavesNeeded } })}>Send them in {c.wavesNeeded} groups</Button>}
      <details><summary>Every spawn</summary><table className="table"><thead><tr><th>Spawn</th><th className="num">People</th><th className="num">In its zone</th></tr></thead><tbody>{c.spawns.map((s) => <tr key={s.id}><td>{s.label}</td><td className="num">{s.capacity}</td><td className="num">{s.zoneCapacity ?? '–'}</td></tr>)}</tbody></table></details>
    </section>
  );
}

/** Whether the pass can be earned in time on this map and with these rules. */
export function PassForecast({ view }: { view: HostView }) {
  const { plan, match } = view;
  if (!match.config.hunt || match.status !== 'lobby' || plan.stages.length === 0) return null;
  return (
    <section className="stack">
      <h3>Can the pass be earned?</h3>
      <p>It needs {plan.needed} different QR codes. A steady squad has time for about <strong>{plan.likely}</strong>. This is an estimate from the map and the rules, not a promise.</p>
      {plan.warnings.length > 0 && <ul className="problems">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      <table className="table"><thead><tr><th>Moment</th><th className="num">Minute</th><th className="num">QR codes open</th><th>Closing then</th></tr></thead>
        <tbody>{plan.stages.map((s) => <tr key={s.name}><td>{s.name}</td><td className="num">{s.atMin}</td><td className="num">{s.stations.length}</td><td className="small">{s.closing.join(', ') || '–'}</td></tr>)}</tbody></table>
    </section>
  );
}

export function Stations({ view }: { view: HostView }) {
  const [only, setOnly] = useState<'busy' | 'all'>('busy');
  if (!isRunning(view)) return null;
  const rows = view.stations.filter((s) => only === 'all' || s.players > 0 || s.running.length > 0).toSorted((a, b) => b.players / b.capacity - a.players / a.capacity || a.number - b.number);
  return (
    <section className="stack">
      <header className="row apart"><h3>Stations</h3><div className="row chips"><button type="button" aria-pressed={only === 'busy'} onClick={() => setOnly('busy')}>In use</button><button type="button" aria-pressed={only === 'all'} onClick={() => setOnly('all')}>All {view.stations.length}</button></div></header>
      {rows.length === 0 ? <p className="soft">Nobody is checked in anywhere.</p> : (
        <div className="scroll"><table className="table"><thead><tr><th>QR</th><th>Station</th><th className="num">People</th><th>Closes in</th><th>Solving there</th></tr></thead>
          <tbody>{rows.map((s) => <tr key={s.id} className={s.players > s.capacity ? 'over' : s.full ? 'full' : ''}><td>{s.number}</td><td>{s.label}{!s.open && <span className="small soft"> closed</span>}</td><td className="num">{s.players} of {s.capacity}</td><td className="tabular">{s.closesAt === null || !s.open || s.closesAt <= view.clock.now ? '–' : formatTime(s.closesAt - view.clock.now)}</td><td className="small">{s.running.join(', ')}</td></tr>)}</tbody></table></div>
      )}
      <p className="small soft">People are counted from scans in the last few minutes. It is an estimate, not a head count.</p>
    </section>
  );
}
