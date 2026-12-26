import { useEffect, useState } from 'react';
import { SPECIAL_INFO, SPECIALS, WORLD_EVENT_INFO, WORLD_EVENTS } from '../../shared/constants.ts';
import type { SpecialKind, WorldEventKind } from '../../shared/constants.ts';
import type { HostSpecialView, HostView } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { formatTime } from '../lib/clock.ts';
import { Button, Countdown, Sheet } from '../ui/common.tsx';
import { ConfirmButton } from './confirm.tsx';
import { act, command } from './store.ts';

const AT_STATION = new Set<SpecialKind>(['golden', 'landmark', 'control']);
const WHEN = [[0, 'Now'], [60, 'In 1 minute'], [180, 'In 3 minutes'], [300, 'In 5 minutes'], [600, 'In 10 minutes'], [1200, 'In 20 minutes']] as const;

export function Events({ view }: { view: HostView }) {
  const { match, specials } = view;
  const open = match.status === 'deploy' || match.status === 'live';
  const waiting = specials.filter((x) => x.photos.some((p) => p.status === 'pending'));
  return (
    <div className="stack loose events-page">
      <h1>Events</h1>
      {!open && <p className="soft">{match.status === 'lobby' ? 'You can plan events as soon as the match starts.' : 'No more events can start in this match.'}</p>}
      {specials.some((x) => x.kind === 'photo') && <Judging view={view} />}
      {open && <PlanForm view={view} />}
      {match.status === 'live' && <Classic view={view} />}
      {specials.length > 0 && (
        <section className="stack"><h2>Surprise events in this match</h2>
          <ul className="event-list">{specials.toReversed().map((x) => <EventRow key={x.id} x={x} />)}</ul></section>
      )}
      {match.config.shooter && match.status !== 'lobby' && match.status !== 'ended' && <Quiet view={view} />}
      {waiting.length === 0 && specials.some((x) => x.photos.length > 0) && (
        <ConfirmButton kind="quiet" label="Delete all event photos now" title="Delete every event photo?" confirm="Delete photos" onConfirm={() => act(async () => { const { count } = await api<{ count: number }>('DELETE', '/api/host/event-photos?which=all'); return { note: `${count} photos deleted` }; })}><p>Rewards stay as they are. The pictures are gone for good. They would otherwise be deleted by themselves within a day, or with the next match.</p></ConfirmButton>
      )}
    </div>
  );
}

function PlanForm({ view }: { view: HostView }) {
  const { config } = view.match;
  const [kind, setKind] = useState<SpecialKind>('golden');
  const [startsInSec, setStart] = useState(0);
  const [minutes, setMinutes] = useState(Math.max(1, Math.round(config.eventLengthSec / 60)));
  const [points, setPoints] = useState<number>(config.points.events.golden);
  const [stationId, setStation] = useState('');
  const [squadId, setSquad] = useState('');
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState('');
  const choose = (next: SpecialKind) => { setKind(next); setPoints(config.points.events[next]); setStation(''); setText(''); setAnswer(''); };
  const send = () => command({
    type: 'event.plan', kind, startsInSec, lengthSec: minutes * 60, points, stationId: AT_STATION.has(kind) && stationId ? stationId : undefined,
    squadIds: squadId ? [squadId] : undefined, text: text.trim() || undefined, answer: kind === 'photo' && answer.trim() ? answer.trim() : undefined,
  });
  return (
    <form className="stack panel" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <h2>Plan a surprise event</h2>
      <div className="kinds" role="group" aria-label="Kind of event">{SPECIALS.map((k) => <button key={k} type="button" aria-pressed={k === kind} onClick={() => choose(k)}><strong>{SPECIAL_INFO[k].name}</strong><span className="small">{SPECIAL_INFO[k].blurb}</span></button>)}</div>
      <div className="rule-grid">
        <div className="field"><label htmlFor="ev-start">Starts</label><select id="ev-start" value={startsInSec} onChange={(e) => setStart(Number(e.target.value))}>{WHEN.map(([n, name]) => <option key={n} value={n}>{name}</option>)}</select></div>
        <div className="field"><label htmlFor="ev-length">Minutes long</label><input id="ev-length" type="number" min="1" max="60" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /></div>
        <div className="field"><label htmlFor="ev-points">Points</label><input id="ev-points" type="number" min="0" max="1000" value={points} onChange={(e) => setPoints(Number(e.target.value))} /></div>
        {AT_STATION.has(kind) && <div className="field"><label htmlFor="ev-station">Station</label><select id="ev-station" value={stationId} onChange={(e) => setStation(e.target.value)}><option value="">Any that fits</option>{view.stations.filter((s) => s.open).map((s) => <option key={s.id} value={s.id}>{s.number} · {s.label}</option>)}</select></div>}
        <div className="field"><label htmlFor="ev-squad">For</label><select id="ev-squad" value={squadId} onChange={(e) => setSquad(e.target.value)}><option value="">Every squad</option>{view.squads.map((s) => <option key={s.id} value={s.id}>Only {s.name}</option>)}</select></div>
      </div>
      {(kind === 'photo' || kind === 'landmark') && <div className="field"><label htmlFor="ev-text">{kind === 'photo' ? 'What to photograph. Only props you have put out' : 'Clue to the place'} (optional)</label><input id="ev-text" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder={kind === 'photo' ? 'Leave empty for a prop chosen by the game' : 'Leave empty to use the station’s own clue'} /></div>}
      {kind === 'photo' && <div className="field"><label htmlFor="ev-answer">Word printed on the prop card (optional)</label><input id="ev-answer" value={answer} maxLength={40} onChange={(e) => setAnswer(e.target.value)} /><span className="small soft">Squads that would rather not take a photo type this word, and it is checked by itself. Without a word, you judge what they type.</span></div>}
      <div className="row wrap"><Button type="submit" kind="main">{startsInSec ? 'Plan it' : 'Start it now'}</Button>{view.clock.paused && <span className="small soft">The match is paused. Its time starts when you resume.</span>}</div>
    </form>
  );
}

const STATUS = { planned: 'Planned', running: 'Running', ended: 'Over', cancelled: 'Called off' };
function EventRow({ x }: { x: HostSpecialView }) {
  return (
    <li className={x.status}>
      <div className="grow">
        <p><strong>{x.name}</strong> <span className="small">{STATUS[x.status]}{x.status === 'planned' ? <>, starts in <Countdown to={x.startsAt} /></> : x.status === 'running' ? <>, <Countdown to={x.until} /> left</> : ''}. {x.points} points{x.station && `. At ${x.station}`}{x.squads && `. Only for ${x.squads.join(', ')}`}</span></p>
        <p className="small soft">{x.text}{x.answer && ` Word on the card: ${x.answer}.`}</p>
        {x.holding.length > 0 && <p className="small">{x.contested && 'Contested. '}{x.holding.map((h) => `${h.squad} ${Math.floor(h.heldMs / 1000)} s`).join(', ')}</p>}
        {x.winners.length > 0 && <p className="good">Won by {x.winners.map((w) => `${w.squad} (+${w.points})`).join(', ')}</p>}
      </div>
      {(x.status === 'planned' || x.status === 'running') && <ConfirmButton kind="quiet" label="Call off" title={`Call off ${x.name}?`} confirm="Call it off" onConfirm={() => command({ type: 'event.cancel', eventId: x.id })}><p>Nobody loses anything. Rewards already given stay.</p></ConfirmButton>}
    </li>
  );
}

/** Photo entries in the order they arrived. That order decides, whichever is judged first. */
function Judging({ view }: { view: HostView }) {
  const events = view.specials.filter((x) => x.kind === 'photo' && x.photos.length > 0);
  if (events.length === 0) return null;
  return (
    <section className="stack">
      <h2>Entries to judge</h2>
      <p className="small soft">In the order the server received them. The first one you accept wins, and nobody wins while an earlier one still waits. You can change a decision until the match ends. The points move with it.</p>
      {events.toReversed().map((x) => (
        <div key={x.id} className="stack"><p><strong>{x.name}:</strong> {x.text}</p>
          <ol className="entries">{x.photos.toSorted((a, b) => a.seq - b.seq).map((p) => <Entry key={p.id} p={p} />)}</ol></div>
      ))}
    </section>
  );
}

function Entry({ p }: { p: HostSpecialView['photos'][number] }) {
  const [url, setUrl] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [big, setBig] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (p.kind !== 'photo') return undefined;
    let made = '';
    let current = true;
    fetch(`/api/event-photo/${p.id}`).then(async (r) => {
      if (!current) return;
      if (!r.ok) { setGone(true); return; }
      made = URL.createObjectURL(await r.blob());
      setUrl(made);
    }).catch(() => { if (current) setGone(true); });
    return () => { current = false; if (made) URL.revokeObjectURL(made); };
  }, [p.id, p.kind]);
  const judge = (approve: boolean, why = '') => command({ type: 'event.review', photoId: p.id, approve, reason: why });
  return (
    <li className={`${p.status} ${p.won ? 'won' : ''}`}>
      <b className="seq">{p.seq}</b>
      {p.kind === 'photo' ? (url ? <button type="button" className="thumb" onClick={() => setBig(true)} aria-label={`Look at the entry of ${p.squad}`}><img src={url} alt={`Entry of ${p.squad}`} /></button> : <span className="thumb small soft">{gone ? 'Deleted' : 'Loading'}</span>) : <span className="thumb typed">{p.text || 'Typed the right word'}</span>}
      <div className="grow"><p><strong>{p.squad}</strong> <span className="small soft">by {p.by} at {formatTime(p.at)}</span></p>
        <p className="small">{p.won ? 'Accepted, and has the reward' : p.status === 'approved' ? 'Accepted, but not the first' : p.status === 'rejected' ? `Not accepted: ${p.reason}` : 'Waiting for you'}</p></div>
      <div className="row wrap">
        {p.status !== 'approved' && <Button kind={p.status === 'pending' ? 'main' : 'quiet'} className="small" onClick={() => judge(true)}>Accept</Button>}
        {p.status !== 'rejected' && <Button kind="quiet" className="small" onClick={() => setRefusing(true)}>{p.status === 'approved' ? 'Take back' : 'Turn down'}</Button>}
      </div>
      {big && url && <Sheet wide title={`${p.squad}, entry ${p.seq}`} onClose={() => setBig(false)}><img className="big-entry" src={url} alt={`Entry of ${p.squad}`} /></Sheet>}
      {refusing && (
        <Sheet title={`Turn down the entry of ${p.squad}?`} onClose={() => setRefusing(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void judge(false, reason).then((ok) => { if (ok) setRefusing(false); }); }}>
            <div className="field"><label htmlFor="refuse">Reason, shown to the squad</label><input id="refuse" value={reason} maxLength={120} required onChange={(e) => setReason(e.target.value)} placeholder="The prop is not in it" /></div>
            <Button type="submit" kind="main">Turn it down</Button>
          </form>
        </Sheet>
      )}
    </li>
  );
}

/** The events that were there before: supply drops, double points and so on. */
export function Classic({ view }: { view: HostView }) {
  const { clock, stations, drops, events } = view;
  const [kind, setKind] = useState<WorldEventKind>('supply_drop');
  const [where, setWhere] = useState('');
  return (
    <section className="stack">
      <div className="trigger-event">
        <div className="field"><label htmlFor="kind">Trigger an event</label>
          <select id="kind" value={kind} onChange={(e) => setKind(e.target.value as WorldEventKind)}>{WORLD_EVENTS.map((k) => <option key={k} value={k}>{WORLD_EVENT_INFO[k].name}</option>)}</select></div>
        {kind === 'supply_drop' && (
          <div className="field"><label htmlFor="where">Station</label>
            <select id="where" value={where} onChange={(e) => setWhere(e.target.value)}><option value="">Any open station</option>{stations.filter((s) => s.open).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></div>
        )}
        <Button disabled={clock.paused} onClick={() => command({ type: 'triggerEvent', kind, checkpointId: kind === 'supply_drop' && where ? where : undefined })}>Trigger</Button>
      </div>
      {(drops.length > 0 || events.length > 0) && <p className="small">Running: {[...drops.map((d) => `Supply drop at ${d.label} (${d.left} left)`), ...events.map((e) => WORLD_EVENT_INFO[e.kind].name)].join(', ')}</p>}
    </section>
  );
}

function Quiet({ view }: { view: HostView }) {
  const [zoneId, setZone] = useState('');
  const [startsInSec, setStart] = useState(0);
  const [minutes, setMinutes] = useState(10);
  const zones = view.stations.filter((s, i, all) => all.findIndex((x) => x.zoneId === s.zoneId) === i);
  return (
    <section className="stack panel">
      <h2>No shooting for a while</h2>
      <p className="small soft">For a briefing, visitors or a busy corridor. Shots there are refused, and everything else goes on.</p>
      <div className="trigger-event">
        <div className="field"><label htmlFor="q-zone">Where</label><select id="q-zone" value={zoneId} onChange={(e) => setZone(e.target.value)}><option value="">Everywhere</option>{zones.map((s) => <option key={s.zoneId} value={s.zoneId}>Around {s.label}</option>)}</select></div>
        <div className="field"><label htmlFor="q-start">Starts</label><select id="q-start" value={startsInSec} onChange={(e) => setStart(Number(e.target.value))}>{WHEN.map(([n, name]) => <option key={n} value={n}>{name}</option>)}</select></div>
        <div className="field"><label htmlFor="q-length">Minutes</label><input id="q-length" type="number" min="1" max="90" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /></div>
        <Button onClick={() => command({ type: 'quiet', zoneId: zoneId || null, startsInSec, lengthSec: minutes * 60 })}>No shooting</Button>
      </div>
      <ul className="event-list">{view.quiet.map((q) => <li key={q.id} className="running"><p className="grow">{q.zone ?? 'Everywhere'}: {q.from > view.clock.now ? <>starts in <Countdown to={q.from} /></> : <>ends in <Countdown to={q.until} /></>}</p><Button kind="quiet" className="small" onClick={() => command({ type: 'quiet.end', quietId: q.id })}>End it</Button></li>)}</ul>
    </section>
  );
}
