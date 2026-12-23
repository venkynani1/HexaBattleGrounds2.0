import { useState } from 'react';
import { SHOOTER } from '../../shared/constants.ts';
import type { PlayerView } from '../../shared/protocol.ts';
import { Button, Sheet } from '../ui/common.tsx';
import { squadNumber } from '../lib/names.ts';
import { Memories } from './memories.tsx';
import { Formation } from './roles.tsx';
import { Board } from './scores.tsx';
import { useStore } from './store.ts';

const ordinal = (n: number): string => {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${tail}`;
};

export function Results({ view }: { view: PlayerView }) {
  const { squad, me, match } = view;
  const { board, signOut } = useStore();
  const [leaving, setLeaving] = useState(false);
  const row = board.find((r) => r.squadId === squad.id);
  const shared = row && board.filter((r) => r.rank === row.rank).length > 1;
  const stats: [string, number][] = [
    ['Stations visited', me.stats.stations], ['Missions', me.stats.missions],
    ...(match.config.shooter && me.role === SHOOTER ? [['Hits', me.stats.hits], ['Knockouts', me.stats.knockouts], ['Shots', me.stats.shots]] as [string, number][] : []),
    ...(me.role === 'medic' ? [['HP healed', me.stats.healed], ['Revives', me.stats.revives]] as [string, number][] : []),
    ['Times knocked out', me.stats.downs],
  ];
  return (
    <main className={`page results ${row?.rank === 1 ? 'won' : ''}`}>
      <header className="stack finish">
        <p className="soft">Operation complete{match.config.practice && '. Practice match'}</p>
        {row && <p className="place">{row.rank === 1 ? (shared ? 'Shared win' : 'Winners') : `${ordinal(row.rank)}${shared ? ' (shared)' : ''}`}</p>}
        <p className="squad-number">{squadNumber(squad.number)}</p>
        <h2>{squad.name}, {squad.score} points</h2>
      </header>
      <Formation members={squad.members} me={me.id} />
      <section className="stack">
        <h3>{me.name}, your match</h3>
        <dl className="stats">{stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="tabular">{value}</dd></div>)}</dl>
      </section>
      <Memories view={view} rank={row?.rank ?? null} />
      <section className="stack"><h3>Final standings</h3><Board mine={squad.id} /></section>
      <Button kind="quiet" onClick={() => setLeaving(true)}>Leave this match</Button>
      {leaving && (
        <Sheet title="Leave this match?" onClose={() => setLeaving(false)}>
          <p>Stay signed in if the Game Master plans another round with the same squads.</p>
          <Button kind="danger" onClick={() => signOut('')}>Leave</Button>
        </Sheet>
      )}
    </main>
  );
}
