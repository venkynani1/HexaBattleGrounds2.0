import { useStore } from './store.ts';

export function Board({ mine }: { mine: string }) {
  const board = useStore((s) => s.board);
  return (
    <ol className="board">
      {board.map((r) => (
        <li key={r.squadId} className={r.squadId === mine ? 'mine' : ''}>
          <span className="rank tabular">{r.rank}</span>
          <span className="grow"><strong>{r.name}</strong><span className="small soft">{r.knockouts} {r.knockouts === 1 ? 'knockout' : 'knockouts'}{r.core !== null && `, Core ${r.core === 1 ? 'first' : `no. ${r.core}`}`}</span></span>
          <strong className="points tabular">{r.score}</strong>
        </li>
      ))}
    </ol>
  );
}
