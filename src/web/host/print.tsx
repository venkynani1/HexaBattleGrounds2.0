import { useState } from 'react';
import { inPlay, stationNumbers } from '../../shared/campus.ts';
import type { Checkpoint } from '../../shared/campus.ts';
import { LEVELS, MISSION_INFO } from '../../shared/constants.ts';
import type { HostView } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { Button, Qr } from '../ui/common.tsx';
import { useCampusStore, useLiveCampus } from './campus-store.ts';
import { ConfirmButton } from './confirm.tsx';
import { act, useHost } from './store.ts';

type What = 'stations' | 'inventory' | 'answers' | 'badges' | 'join';

const PER_PAGE = [1, 2, 4, 6] as const;
/** What a black A4 page costs at a print shop, in rupees, until the Game Master types another number. */
const PAGE_COST = 2;

export function Print({ view }: { view: HostView }) {
  const loaded = useLiveCampus();
  const load = useCampusStore((s) => s.load);
  const draftName = useCampusStore((s) => (s.draftId ? s.campus?.name : undefined));
  const dirty = useCampusStore((s) => s.dirty && !s.draftId);
  const { publicUrl } = useHost();
  const [what, setWhat] = useState<What>('stations');
  const [perPage, setPerPage] = useState(4);
  const [cost, setCost] = useState(PAGE_COST);
  const [places, setPlaces] = useState(false);
  const [count, setCount] = useState(40);
  const [badges, setBadges] = useState<{ prefix: string; badges: { code: string; number: number }[] } | null>(null);
  if (!loaded) return <p>Loading…</p>;
  const { campus, codes, prefix } = loaded;
  const numbers = stationNumbers(campus);
  const zones = new Map(campus.buildings.flatMap((b) => b.floors.flatMap((f) => f.zones.map((z) => [z.id, { zone: z, text: `${b.name}, ${f.name}, ${z.name}`, short: `${b.name}, ${f.name}` }] as const))));
  const place = (zoneId: string) => zones.get(zoneId);
  const byNumber = campus.checkpoints.toSorted((a, b) => numbers.get(a.id)! - numbers.get(b.id)!);
  const active = (c: Checkpoint) => c.enabled && inPlay(c, place(c.zoneId)?.zone);
  const stations = byNumber.filter((c) => active(c) && codes[c.id]);
  const off = byNumber.filter((c) => !active(c));
  const pages = what === 'stations' ? Math.ceil(stations.length / perPage) : what === 'inventory' ? Math.max(1, Math.ceil(stations.length / 32)) : what === 'answers' ? Math.max(1, Math.ceil(campus.missions.length / 30)) : what === 'badges' ? Math.ceil((badges?.badges.length ?? 0) / 8) : 1;
  const joinUrl = `${publicUrl}/join/${view.match.code}`;
  const tabs = ([['stations', 'Station posters'], ['inventory', 'Host inventory'], ['answers', 'Answer sheet'], ['badges', 'Target badges'], ['join', 'Join poster']] as const).filter(([id]) => id !== 'badges' || view.match.config.shooter);
  return (
    <div className="stack loose">
      <div className="no-print stack loose">
        <h1>Print</h1>
        <div className="row wrap tools" role="group" aria-label="What to print">{tabs.map(([id, name]) => <button key={id} type="button" aria-pressed={what === id} onClick={() => setWhat(id)}>{name}</button>)}</div>
        {draftName && <p className="warn">This prints the current campus, {campus.name}. The draft {draftName} gets its codes when you make it current.</p>}
        {what === 'stations' && (
          <div className="stack">
            <p>One poster per open station, thin black lines only, to save ink. Put each one up exactly where the inventory says, at eye level and out of walkways.</p>
            {dirty && <p className="warn">Save the campus first, so that new stations have codes.</p>}
            {campus.sample && <p className="warn">These are for the sample campus.</p>}
            {off.length > 0 && <p className="small soft">Not printed, because {off.length === 1 ? 'it is' : 'they are'} switched off or not approved: {off.map((c) => `QR ${numbers.get(c.id)}`).join(', ')}.</p>}
            <div className="row wrap end">
              <div className="field narrow"><label htmlFor="per">Posters per A4 page</label><select id="per" value={perPage} onChange={(e) => setPerPage(Number(e.target.value))}>{PER_PAGE.map((n) => <option key={n} value={n}>{n}{n === 1 ? ', easiest to scan' : n === 6 ? ', cheapest' : ''}</option>)}</select></div>
              <label className="check"><input type="checkbox" checked={places} onChange={(e) => setPlaces(e.target.checked)} />Print the place on each poster. This gives it away to players who see the pile</label>
            </div>
            {stations.length > 0 && (
              <div className="row"><ConfirmButton kind="quiet" label="Change all station codes" title="Change every station code?" confirm="Change codes" onConfirm={async () => { if (await act(() => api('POST', '/api/host/campus/codes', { ids: campus.checkpoints.map((c) => c.id) }), 'New codes are ready to print')) await load(); }}>
                <p>Do this if someone may have photographed the posters. Every poster already printed stops working.</p>
              </ConfirmButton></div>
            )}
          </div>
        )}
        {what === 'inventory' && <p>For you and the marshals: which poster goes where, with boxes to tick when it is up and when it is back. Keep it away from players.</p>}
        {what === 'answers' && <p>For the Game Master only. The game makes a different puzzle for every squad, so only your own questions have fixed answers. For the rest, the sheet says what the challenge is.</p>}
        {what === 'badges' && (
          <div className="stack">
            <p>Each player links one to their name by scanning it, then wears it in sight. The same badges work for every match. Phones can show a badge too, so printing is optional.</p>
            <div className="row wrap end"><div className="field narrow"><label htmlFor="count">How many</label><input id="count" type="number" min="1" max="120" value={count} onChange={(e) => setCount(Number(e.target.value))} /></div>
              <Button onClick={() => act(async () => { setBadges(await api('POST', '/api/host/badges', { count })); })}>Prepare badges</Button></div>
          </div>
        )}
        {what === 'join' && <p>For the briefing room. It carries this match’s code, {view.match.code}, so print it again if you open an empty lobby.</p>}
        <div className="row wrap end">
          <Button kind="main" disabled={pages === 0} onClick={() => window.print()}>Print {pages} {pages === 1 ? 'page' : 'pages'}</Button>
          <div className="field narrow"><label htmlFor="cost">Rupees per page</label><input id="cost" type="number" min="0" max="100" step="0.5" value={cost} onChange={(e) => setCost(Number(e.target.value))} /></div>
          <p>About <strong>₹{Math.ceil(pages * cost)}</strong> in black and white. Ask your print shop, and type its price here.</p>
        </div>
      </div>

      <div className={`sheets ${what === 'stations' ? `per-${perPage}` : what}`}>
        {what === 'stations' && stations.map((s) => (
          <article key={s.id}>
            <header><b>QR{numbers.get(s.id)}</b><p>Office Shadows{places && <><br />{s.label}. {place(s.zoneId)?.short}</>}</p></header>
            <Qr text={`${prefix}${codes[s.id]}`} label={`Station code for QR ${numbers.get(s.id)}`} />
            <footer><strong>{codes[s.id]}</strong><p>Stand still and to the side, then scan it in the game. Please leave this here until the event is over.</p></footer>
          </article>
        ))}
        {what === 'inventory' && (
          <section className="paper"><h2>Host inventory: {campus.name}</h2><p>{stations.length} posters. Not for players.</p>
            <table><thead><tr><th>QR</th><th>Station</th><th>Where</th><th>Landmark and step-free way</th><th>People</th><th>Up</th><th>Scans</th><th>Back</th></tr></thead>
              <tbody>{stations.map((s) => <tr key={s.id}><td><strong>{numbers.get(s.id)}</strong></td><td>{s.label}</td><td>{place(s.zoneId)?.text}</td><td>{[s.landmark, s.approach].filter(Boolean).join('. ')}</td><td>{s.capacity ?? view.match.config.stationCapacity}</td><td className="box" /><td className="box" /><td className="box" /></tr>)}</tbody></table>
            {off.length > 0 && <p>Not in play, so not printed: {off.map((c) => `QR ${numbers.get(c.id)} ${c.label}`).join(', ')}.</p>}</section>
        )}
        {what === 'answers' && (
          <section className="paper"><h2>Answer sheet: {campus.name}</h2><p>For the Game Master only. Never put this up.</p>
            <table><thead><tr><th>QR</th><th>Challenge</th><th>Kind</th><th>Points</th><th>Answer</th></tr></thead>
              <tbody>{byNumber.flatMap((s) => campus.missions.filter((m) => m.checkpointId === s.id && m.enabled).map((m) => (
                <tr key={m.id}><td><strong>{numbers.get(s.id)}</strong></td><td>{m.title}</td><td>{MISSION_INFO[m.type].name}{m.type !== 'relay' && m.type !== 'question' && `, ${LEVELS[m.difficulty - 1]}`}</td><td>{m.points}</td>
                  <td>{m.type === 'question' ? `${m.question} ${m.answers.join(' or ')}` : m.type === 'relay' ? `Scan QR ${m.route.map((r) => numbers.get(r)).join(', then ')}` : 'Made for each squad'}</td></tr>)))}</tbody></table></section>
        )}
        {what === 'badges' && badges?.badges.map((b) => (
          <article key={b.code}><Qr text={`${badges.prefix}${b.code}`} label={`Badge ${b.number}`} /><footer><strong>{b.number}</strong><p>{b.code}</p></footer></article>
        ))}
        {what === 'join' && <article><header><div><h2>Office Shadows</h2><p>{campus.name}</p></div></header><Qr text={joinUrl} label="Join the match" /><footer><strong>{view.match.code}</strong><p>Scan to join, or open {publicUrl.replace(/^https?:\/\//, '')} and enter the code.</p></footer></article>}
      </div>
    </div>
  );
}
