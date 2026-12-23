import { useStore } from './store.ts';

export function Board({ mine }: { mine: string }) {
  const board = useStore((s) => s.board);
  const shooter = useStore((s) => s.view?.match.config.shooter);
  return (
    <ol className="board">
      {board.map((r) => (
        <li key={r.squadId} className={`${r.squadId === mine ? 'mine' : ''} place-${r.rank}`}>
          <span className="rank tabular">{r.rank}</span>
          <span className="grow"><strong>{r.name}</strong><span className="small soft">{[shooter && `${r.knockouts} ${r.knockouts === 1 ? 'knockout' : 'knockouts'}`, r.core !== null && `Core ${r.core === 1 ? 'first' : `no. ${r.core}`}`].filter(Boolean).join(', ') || `${r.players} players`}</span></span>
          <strong className="points tabular">{r.score}</strong>
        </li>
      ))}
    </ol>
  );
}
