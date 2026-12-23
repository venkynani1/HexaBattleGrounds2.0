import { useState } from 'react';
import { stationNumbers } from '../../shared/campus.ts';
import type { HostView } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { Button, Qr } from '../ui/common.tsx';
import { useCampus } from './campus-store.ts';
import { ConfirmButton } from './confirm.tsx';
import { act, useHost } from './store.ts';

type What = 'stations' | 'badges' | 'join';

export function Print({ view }: { view: HostView }) {
  const { campus, codes, prefix, dirty, load } = useCampus();
  const { publicUrl } = useHost();
  const [what, setWhat] = useState<What>('stations');
  const [perPage, setPerPage] = useState(2);
  const [count, setCount] = useState(40);
  const [badges, setBadges] = useState<{ prefix: string; badges: { code: string; number: number }[] } | null>(null);
  if (!campus) return <p>Loading…</p>;
  const numbers = stationNumbers(campus);
  const stations = campus.checkpoints.filter((c) => c.enabled && codes?.[c.id]);
  const place = (zoneId: string) => campus.buildings.flatMap((b) => b.floors.flatMap((f) => f.zones.map((z) => ({ id: z.id, text: `${b.name}, ${f.name}`, sign: b.code })))).find((z) => z.id === zoneId);
  const pages = what === 'stations' ? Math.ceil(stations.length / perPage) : what === 'badges' ? Math.ceil((badges?.badges.length ?? 0) / 8) : 1;
  const joinUrl = `${publicUrl}/join/${view.match.code}`;
  return (
    <div className="stack loose">
      <div className="no-print stack loose">
        <h1>Print</h1>
        <div className="row wrap tools" role="group" aria-label="What to print">
          {([['stations', 'Station posters'], ['badges', 'Target badges'], ['join', 'Join poster']] as const).filter(([id]) => id !== 'badges' || view.match.config.shooter).map(([id, name]) => <button key={id} type="button" aria-pressed={what === id} onClick={() => setWhat(id)}>{name}</button>)}
        </div>
        {what === 'stations' && (
          <div className="stack">
            <p>One poster per station. Put each one up exactly where the map shows it, at eye level and out of walkways.</p>
            {dirty && <p className="warn">Save the campus first, so that new stations have codes.</p>}
            {campus.sample && <p className="warn">These are for the sample campus.</p>}
            <div className="field narrow"><label htmlFor="per">Posters per A4 page</label><select id="per" value={perPage} onChange={(e) => setPerPage(Number(e.target.value))}><option value={1}>1, easiest to scan</option><option value={2}>2</option><option value={4}>4, cheapest</option></select></div>
            {stations.length > 0 && (
              <ConfirmButton kind="quiet" label="Change all station codes" title="Change every station code?" confirm="Change codes" onConfirm={async () => { if (await act(() => api('POST', '/api/host/campus/codes', { ids: campus.checkpoints.map((c) => c.id) }), 'New codes are ready to print')) await load(); }}>
                <p>Do this if someone may have photographed the posters. Every poster already printed stops working.</p>
              </ConfirmButton>
            )}
          </div>
        )}
        {what === 'badges' && (
          <div className="stack">
            <p>Each player links one to their name by scanning it, then wears it in sight. The same badges work for every match. Phones can show a badge too, so printing is optional.</p>
            <div className="row wrap end"><div className="field narrow"><label htmlFor="count">How many</label><input id="count" type="number" min="1" max="120" value={count} onChange={(e) => setCount(Number(e.target.value))} /></div>
              <Button onClick={() => act(async () => { setBadges(await api('POST', '/api/host/badges', { count })); })}>Prepare badges</Button></div>
          </div>
        )}
        {what === 'join' && <p>For the briefing room. It carries this match’s code, {view.match.code}, so print it again if you open an empty lobby.</p>}
        <div className="row wrap"><Button kind="main" disabled={pages === 0} onClick={() => window.print()}>Print {pages} {pages === 1 ? 'page' : 'pages'}</Button><span className="small soft">Black and white is fine.</span></div>
      </div>

      <div className={`sheets ${what === 'stations' ? `per-${perPage}` : what}`}>
        {what === 'stations' && stations.map((s) => {
          const at = place(s.zoneId);
          return (
            <article key={s.id}>
              <header><b>{numbers.get(s.id)}</b><div><h2>QR {numbers.get(s.id)}</h2><p>{s.label}. {at?.text}</p></div></header>
              <Qr text={`${prefix}${codes![s.id]}`} label={`Station code for ${s.label}`} />
              <footer><strong>{codes![s.id]}</strong><p>Office Shadows station. Stand still, then scan in the game. Please leave this here.</p></footer>
            </article>
          );
        })}
        {what === 'badges' && badges?.badges.map((b) => (
          <article key={b.code}><Qr text={`${badges.prefix}${b.code}`} label={`Badge ${b.number}`} /><footer><strong>{b.number}</strong><p>{b.code}</p></footer></article>
        ))}
        {what === 'join' && <article><header><div><h2>Office Shadows</h2><p>{campus.name}</p></div></header><Qr text={joinUrl} label="Join the match" /><footer><strong>{view.match.code}</strong><p>Scan to join, or open {publicUrl.replace(/^https?:\/\//, '')} and enter the code.</p></footer></article>}
      </div>
    </div>
  );
}
