import { useState } from 'react';
import { WORLD_EVENT_INFO, WORLD_EVENTS } from '../../shared/constants.ts';
import type { WorldEventKind } from '../../shared/constants.ts';
import type { HostView } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { formatTime, useMatchNow } from '../lib/clock.ts';
import { Button, Countdown, Qr } from '../ui/common.tsx';
import { FloorMap } from '../ui/map.tsx';
import { ConfirmButton } from './confirm.tsx';
import { People, ZoneCircle } from '../ui/people.tsx';
import type { MapPerson } from '../ui/people.tsx';
import { stationNumbers } from '../../shared/campus.ts';
import { Passes } from './passes.tsx';
import { useCampus } from './campus-store.ts';
import { act, command, useHost } from './store.ts';

export function Control({ view }: { view: HostView }) {
  const { match, clock } = view;
  return (
    <div className="control">
      <div className="stack loose">
        {view.hazards.filter((h) => !h.cleared).map((h) => (
          <section key={h.id} className="hazard" role="alert">
            <div className="grow"><h3>Safety report from {h.player}</h3><p>{h.message}</p><p className="small">{h.station ? `Last check-in: ${h.station}. ` : ''}At {formatTime(h.at)}</p></div>
            <Button onClick={() => command({ type: 'clearHazard', hazardId: h.id })}>Dealt with</Button>
          </section>
        ))}
        {match.status === 'lobby' ? <Lobby view={view} /> : match.status === 'ended' ? <Ended view={view} /> : <Running view={view} />}
        <Passes view={view} />
        <LiveMap view={view} />
      </div>
      <aside className="stack loose">
        <section><h3>Standings</h3><Standings view={view} /></section>
        {match.status !== 'lobby' && match.status !== 'ended' && !clock.paused && <Announce />}
        <Feed />
      </aside>
    </div>
  );
}

function Lobby({ view }: { view: HostView }) {
  const { match, players, squads, problems } = view;
  const { publicUrl } = useHost();
  const { config } = match;
  const joinUrl = `${publicUrl}/join/${match.code}`;
  return (
    <section className="lobby-panel">
      <div className="lobby-qr"><Qr text={joinUrl} label="Join this match" /></div>
      <div className="stack grow">
        <p className="soft">Match code</p>
        <p className="match-code">{match.code}</p>
        <p className="small soft">Players scan the code or open {joinUrl}</p>
        <p><strong>{players.length}</strong> players in <strong>{squads.length}</strong> squads. {players.filter((p) => p.ready).length} ready, {players.filter((p) => p.online).length} online{config.hunt && `, ${players.filter((p) => p.sharing).length} sharing location`}.</p>
        {match.config.hunt && !view.centred && <p className="small warn">The players’ map has no safe circle yet. Stand at the Shadow Core with your phone, open its station under Campus, and press “Use where I am standing”.</p>}
        {problems.length > 0 && <ul className="problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <div className="row wrap">
          <ConfirmButton kind="main" label="Start deployment" title="Start the match?" confirm="Start" disabled={problems.length > 0} onConfirm={() => command({ type: 'start' })}>
            <p>{squads.length} squads get {Math.round(config.deploymentSec / 60 * 10) / 10} minutes to walk to their spawn stations. Then {config.durationMin} minutes of play begin.</p>
            <p>Before you start: everyone has heard the ground rules, stations are up, and routes are clear.</p>
          </ConfirmButton>
          {(squads.length > 0) && (
            <ConfirmButton kind="quiet" label="Clear the lobby" title="Remove everyone?" confirm="Clear lobby" onConfirm={() => act(() => api('POST', '/api/host/match', { keepSquads: false }), 'A new lobby is open')}>
              <p>All {players.length} players are signed out, and the match gets a new code.</p>
            </ConfirmButton>
          )}
        </div>
        {config.practice && <p className="small warn">Practice rules are on. Change that under Rules.</p>}
      </div>
    </section>
  );
}

function Running({ view }: { view: HostView }) {
  const { match, clock, stations, drops, events } = view;
  const now = useMatchNow();
  const [kind, setKind] = useState<WorldEventKind>('supply_drop');
  const [where, setWhere] = useState('');
  const percent = (t: number) => `${Math.min(100, (t / match.endAt) * 100)}%`;
  return (
    <section className="stack loose">
      {clock.emergency && <p className="hazard"><strong>Every phone shows: {clock.pauseMessage}</strong></p>}
      <div className="timeline" role="img" aria-label={`Match progress, ${formatTime(now)} of ${formatTime(match.endAt)}`}>
        <span style={{ width: percent(match.liveAt) }} className="t-deploy">Deploy</span>
        <span style={{ width: `calc(${percent(match.finaleAt)} - ${percent(match.liveAt)})` }} className="t-live">Live</span>
        <span className="t-finale grow">Finale</span>
        <i style={{ left: percent(now) }} />
      </div>
      <p className="small soft">{match.ringsClosed} of {match.config.ringPercents.length} zone closures done.{match.nextRing && <> Next in <Countdown to={match.nextRing.at} />.</>} Match ends in <Countdown to={match.endAt} />.</p>
      <div className="row wrap">
        {match.status === 'deploy' && <ConfirmButton label="Go live now" title="End deployment early?" confirm="Go live" disabled={clock.paused} onConfirm={() => command({ type: 'skipDeployment' })}><p>Play starts now and keeps its full length. Do this only when everyone is in position.</p></ConfirmButton>}
        {match.status === 'live' && <ConfirmButton label="Start finale now" title="Start the finale early?" confirm="Start finale" disabled={clock.paused} onConfirm={() => command({ type: 'startFinale' })}><p>Every zone except the Shadow Core closes at once.{match.config.hunt && ' Squads with a pass gather there, and you scan them in before the final challenge starts.'}</p></ConfirmButton>}
        <ConfirmButton kind="danger" label="End match" title="End the match for everyone?" confirm="End match" onConfirm={() => command({ type: 'end' })}><p>Scores are final as they stand. This cannot be undone.</p></ConfirmButton>
      </div>
      {match.status === 'live' && (
        <div className="trigger-event">
          <div className="field"><label htmlFor="kind">Trigger an event</label>
            <select id="kind" value={kind} onChange={(e) => setKind(e.target.value as WorldEventKind)}>{WORLD_EVENTS.map((k) => <option key={k} value={k}>{WORLD_EVENT_INFO[k].name}</option>)}</select></div>
          {kind === 'supply_drop' && (
            <div className="field"><label htmlFor="where">Station</label>
              <select id="where" value={where} onChange={(e) => setWhere(e.target.value)}><option value="">Any open station</option>{stations.filter((s) => s.open).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></div>
          )}
          <Button disabled={clock.paused} onClick={() => command({ type: 'triggerEvent', kind, checkpointId: kind === 'supply_drop' && where ? where : undefined })}>Trigger</Button>
        </div>
      )}
      {(drops.length > 0 || events.length > 0) && (
        <p className="small">Running: {[...drops.map((d) => `Supply drop at ${d.label} (${d.left} left)`), ...events.map((e) => WORLD_EVENT_INFO[e.kind].name)].join(', ')}</p>
      )}
    </section>
  );
}

function Ended({ view }: { view: HostView }) {
  const top = view.board.filter((r) => r.rank === 1);
  const open = (keepSquads: boolean) => act(() => api('POST', '/api/host/match', { keepSquads }), 'A new lobby is open');
  return (
    <section className="stack">
      <p className="soft">Match finished</p>
      <h1>{top.map((r) => r.name).join(' and ') || 'No squads'}{top.length > 0 && ` ${top.length > 1 ? 'share the win' : 'win'}`}</h1>
      <div className="row wrap">
        <Button kind="main" onClick={() => open(true)}>New match, same squads</Button>
        <ConfirmButton label="New match, empty lobby" title="Open an empty lobby?" confirm="Open lobby" onConfirm={() => open(false)}><p>Players are signed out and join again with a new code. Results stay under History.</p></ConfirmButton>
      </div>
    </section>
  );
}

export function Standings({ view }: { view: HostView }) {
  if (view.board.length === 0) return <p className="soft">No squads yet.</p>;
  return (
    <table className="table">
      <thead><tr><th>#</th><th>Squad</th><th className="num">KOs</th><th className="num">Points</th></tr></thead>
      <tbody>{view.board.map((r) => <tr key={r.squadId}><td>{r.rank}</td><td>{r.name}{r.core !== null && <span className="small warn"> Core {r.core}</span>}</td><td className="num">{r.knockouts}</td><td className="num"><strong>{r.score}</strong></td></tr>)}</tbody>
    </table>
  );
}

function Announce() {
  const [text, setText] = useState('');
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void command({ type: 'announce', message: text }).then((ok) => { if (ok) setText(''); }); }}>
      <label htmlFor="announce"><h3>Message every phone</h3></label>
      <div className="row"><input id="announce" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} required /><Button type="submit">Send</Button></div>
    </form>
  );
}

function Feed() {
  const feed = useHost((s) => s.feed);
  return (
    <section><h3>What is happening</h3>
      <ol className="feed">{feed.slice(0, 80).map((f) => <li key={f.seq} className={f.type}><time className="tabular">{formatTime(f.at)}</time>{f.text}</li>)}</ol>
      {feed.length === 0 && <p className="soft">Nothing yet.</p>}
    </section>
  );
}

function LiveMap({ view }: { view: HostView }) {
  const { campus } = useCampus();
  const now = useMatchNow();
  const [floorId, setFloorId] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  if (!campus?.buildings.length) return null;
  const floors = campus.buildings.flatMap((b) => b.floors.map((f) => ({ b, f })));
  const { f: floor } = floors.find((x) => x.f.id === floorId) ?? floors[0]!;
  const states = new Map(view.stations.map((s) => [s.id, s]));
  const crowd = (id: string) => floors.find((x) => x.f.id === id)!.f.zones.reduce((n, z) => n + view.stations.filter((s) => s.zoneId === z.id).reduce((a, s) => a + s.players, 0), 0);
  const { hunt } = view.match.config;
  const numbers = stationNumbers(campus);
  const markers: MapPerson[] = view.players.flatMap((p) => (p.place ? [{ id: p.id, label: p.name, kind: p.outside ? 'rival' as const : 'mate' as const, down: p.hp <= 0, place: p.place }] : []));
  const outside = view.players.filter((p) => p.outside);
  const station = picked ? states.get(picked) : undefined;
  return (
    <section className="stack">
      <div className="row wrap floors">{floors.map(({ b, f }) => <button key={f.id} type="button" aria-pressed={f.id === floor.id} onClick={() => setFloorId(f.id)}>{b.code} · {f.name}{crowd(f.id) > 0 && <b>{crowd(f.id)}</b>}</button>)}</div>
      <FloorMap
        floor={floor}
        zoneClass={(z) => (z.kind === 'restricted' ? 'restricted' : view.zones[z.id]?.open === false ? 'closed' : view.match.nextRing?.warned && view.zones[z.id]?.closesAt === view.match.nextRing.at ? 'soon' : z.core ? 'core' : '')}
        zoneNote={(z) => (z.kind === 'restricted' ? 'No entry' : `${view.stations.filter((s) => s.zoneId === z.id).reduce((a, s) => a + s.players, 0)} players`)}
        stations={campus.checkpoints.filter((c) => floor.zones.some((z) => z.id === c.zoneId)).map((c) => ({ id: c.id, label: `${hunt ? `${numbers.get(c.id)} · ` : ''}${c.label} (${states.get(c.id)?.players ?? 0})`, short: `${numbers.get(c.id)} (${states.get(c.id)?.players ?? 0})`, position: c.position, open: states.get(c.id)?.open ?? false, kind: picked === c.id ? 'selected' : 'plain', drop: view.drops.some((d) => d.label === c.label) }))}
        onStation={setPicked}
      >
        {hunt && <><ZoneCircle floor={floor} circle={view.circle} soon={view.match.nextRing?.warned ?? false} /><People floor={floor} people={markers} now={now} /></>}
      </FloorMap>
      {hunt && outside.length > 0 && <p className="small warn">Outside the zone and losing health: {outside.map((p) => p.name).join(', ')}.</p>}
      {station && (
        <div className="row wrap">
          <strong className="grow">{station.label}: {station.players} here{view.match.status !== 'lobby' && `, ${station.open ? 'open' : 'closed'}`}</strong>
          {view.match.status !== 'lobby' && view.match.status !== 'ended' && <Button kind={station.enabled ? 'danger' : 'plain'} onClick={() => command({ type: 'setCheckpoint', checkpointId: station.id, enabled: !station.enabled })}>{station.enabled ? 'Close this station now' : 'Reopen this station'}</Button>}
        </div>
      )}
    </section>
  );
}
