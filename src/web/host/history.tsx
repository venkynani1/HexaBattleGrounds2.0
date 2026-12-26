import { useCallback, useEffect, useState } from 'react';
import { ROLE_INFO } from '../../shared/constants.ts';
import type { HostView, MatchResults } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { Button } from '../ui/common.tsx';
import { ConfirmButton } from './confirm.tsx';
import { act } from './store.ts';

const cell = (v: string | number) => {
  // A leading =, +, - or @ would run as a formula when the file is opened in a spreadsheet.
  const text = /^[=+\-@\t]/.test(String(v)) && typeof v === 'string' ? `'${v}` : String(v);
  return `"${text.replaceAll('"', '""')}"`;
};
function download(r: MatchResults): void {
  const rows: (string | number)[][] = [
    ['Rank', 'Squad', 'Points', 'Knockouts', 'Core place'], ...r.board.map((b) => [b.rank, b.name, b.score, b.knockouts, b.core ?? '']), [],
    ['Player', 'Squad', 'Role', 'Shots', 'Hits', 'Knockouts', 'Times down', 'HP healed', 'Revives', 'Missions', 'Stations'],
    ...r.players.map((p) => [p.name, p.squad, ROLE_INFO[p.role].name, p.stats.shots, p.stats.hits, p.stats.knockouts, p.stats.downs, p.stats.healed, p.stats.revives, p.stats.missions, p.stats.stations]),
  ];
  const url = URL.createObjectURL(new Blob([`\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `office-shadows-${r.code}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function History({ view }: { view: HostView }) {
  const [matches, setMatches] = useState<MatchResults[] | null>(null);
  const [audit, setAudit] = useState<{ at: string; action: string; detail: unknown }[]>([]);
  const load = useCallback(() => act(async () => {
    setMatches(await api<MatchResults[]>('GET', '/api/host/history'));
    setAudit(await api<typeof audit>('GET', '/api/host/audit'));
  }), []);
  useEffect(() => { void load(); }, [load, view.match.status]);
  return (
    <div className="stack loose">
      <h1>History</h1>
      {matches?.length === 0 && <p className="soft">Finished matches appear here.</p>}
      {matches?.map((r) => (
        <section key={r.matchId} className="stack history-item">
          <header className="row wrap apart">
            <div><h3>{new Date(r.endedAt).toLocaleString()}</h3><p className="small soft">{r.campusName}, {r.durationMin} minutes, {r.players.length} players{r.practice && ', practice'}</p></div>
            <div className="row wrap"><Button onClick={() => download(r)}>Download CSV</Button>
              {r.matchId !== view.match.id && <ConfirmButton kind="quiet" label="Delete" title="Delete this match?" confirm="Delete for good" onConfirm={async () => { await act(() => api('DELETE', `/api/host/history/${r.matchId}`), 'Match deleted'); await load(); }}><p>Its players, results and log are erased. This cannot be undone.</p></ConfirmButton>}</div>
          </header>
          <ol className="podium">{r.board.slice(0, 5).map((b) => <li key={b.squadId}>{b.rank}. {b.name} <strong>{b.score}</strong></li>)}</ol>
        </section>
      ))}
      <details><summary>Host actions</summary><ul className="feed">{audit.map((a) => <li key={`${a.at}${a.action}`}><time>{new Date(a.at).toLocaleString()}</time>{a.action} <span className="small soft">{JSON.stringify(a.detail).slice(0, 160)}</span></li>)}</ul></details>
    </div>
  );
}
