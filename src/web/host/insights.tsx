import { useCallback, useEffect, useState } from 'react';
import { ROLE_INFO, ROLES } from '../../shared/constants.ts';
import type { FeedEntry, HostView } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { formatTime } from '../lib/clock.ts';
import { Button } from '../ui/common.tsx';
import { act } from './store.ts';

/** How the match is going, in numbers, and everything that was done in it. */
export function Insights({ view }: { view: HostView }) {
  const { tally, squads, players } = view;
  const total = tally.reduce((t, x) => ({ started: t.started + x.started, solved: t.solved + x.solved, failed: t.failed + x.timeout + x.jammed, hints: t.hints + x.hints }), { started: 0, solved: 0, failed: 0, hints: 0 });
  const from = (source: string) => squads.filter((s) => s.passSource === source).length;
  return (
    <div className="stack loose">
      <h1>Insights</h1>
      <dl className="pulse">
        <div><dt>Challenges started</dt><dd>{total.started}</dd></div>
        <div><dt>Solved</dt><dd>{total.solved}{total.started > 0 && ` (${Math.round((total.solved / total.started) * 100)}%)`}</dd></div>
        <div><dt>Failed</dt><dd>{total.failed}</dd></div><div><dt>Hints bought</dt><dd>{total.hints}</dd></div>
        {view.match.config.hunt && <><div><dt>Passes earned</dt><dd>{from('earned')}</dd></div><div><dt>With catch-ups</dt><dd>{from('catchup')}</dd></div><div><dt>Given by you</dt><dd>{from('host')}</dd></div></>}
      </dl>
      <section className="stack"><h2>Challenges</h2>
        {tally.length === 0 ? <p className="soft">Nobody has started one yet.</p> : (
          <div className="scroll"><table className="table">
            <thead><tr><th>Challenge</th><th className="num">Started</th><th className="num">Solved</th><th className="num">Average time</th><th className="num">Out of time</th><th className="num">Lock jammed</th><th className="num">Called off</th><th className="num">Wrong answers</th><th className="num">Hints</th></tr></thead>
            <tbody>{tally.toSorted((a, b) => b.started - a.started).map((t) => <tr key={t.id}><td>{t.title}</td><td className="num">{t.started}</td><td className="num">{t.solved}</td><td className="num">{t.averageMs === null ? '–' : formatTime(t.averageMs)}</td><td className="num">{t.timeout}</td><td className="num">{t.jammed}</td><td className="num">{t.cancelled}</td><td className="num">{t.wrong}</td><td className="num">{t.hints}</td></tr>)}</tbody>
          </table></div>
        )}
        <p className="small soft">Called off means that a station closed. It cost the squad nothing and is not counted as failed.</p>
      </section>
      <section className="stack"><h2>Taking part, by role</h2>
        <table className="table"><thead><tr><th>Role</th><th className="num">Players</th><th className="num">Online</th><th className="num">Scanned at least once</th><th className="num">Solved at least one</th></tr></thead>
          <tbody>{ROLES.map((r) => { const list = players.filter((p) => p.role === r); return <tr key={r}><td>{ROLE_INFO[r].name}</td><td className="num">{list.length}</td><td className="num">{list.filter((p) => p.online).length}</td><td className="num">{list.filter((p) => p.stats.stations > 0 || p.scannedAt !== null).length}</td><td className="num">{list.filter((p) => p.stats.missions > 0).length}</td></tr>; })}</tbody></table>
      </section>
      <Log matchId={view.match.id} />
    </div>
  );
}

function Log({ matchId }: { matchId: string }) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<FeedEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const load = useCallback((q: string, before?: number) => act(async () => {
    const page = await api<FeedEntry[]>('GET', `/api/host/feed?q=${encodeURIComponent(q)}${before === undefined ? '' : `&before=${before}`}`);
    setRows((old) => (before === undefined || !old ? page : [...old, ...page]));
    setMore(page.length === 200);
  }), []);
  useEffect(() => { void load(''); }, [load, matchId]);
  return (
    <section className="stack"><h2>Log of this match</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void load(query); }}><input aria-label="Search the log" value={query} maxLength={60} onChange={(e) => setQuery(e.target.value)} placeholder="A name, a station, a word" /><Button type="submit">Search</Button></form>
      {rows?.length === 0 && <p className="soft">Nothing found.</p>}
      <ol className="feed tall">{rows?.map((f) => <li key={f.seq} className={f.type}><time className="tabular">{formatTime(f.at)}</time>{f.text}</li>)}</ol>
      {more && <Button kind="quiet" onClick={() => load(query, rows!.at(-1)!.seq)}>Show older entries</Button>}
    </section>
  );
}
