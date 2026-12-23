import { useEffect, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  around, blocks, cellName, GATE_RULES, GATES, lineCells, lineName, MOVES, OPERATIONS, portCell, portName, readCage, readLines, readMirrors, readPairs, routeCost, signals, trace,
} from '../../shared/boards.ts';
import type { Board, Mirror, Try } from '../../shared/boards.ts';
import type { PuzzleView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { feedback } from '../lib/feedback.ts';
import { Button, Countdown } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';

/*
 * The playing surfaces of the challenges. Each one lets a player try things out on their own phone. Only the finished
 * answer goes to the server, which decides whether it is right.
 */

type Kind<K extends Board['kind']> = Extract<Board, { kind: K }>;
interface Shared { parts: PuzzleView['parts']; keep: string }
interface BoardProps<K extends Board['kind']> extends Shared { board: Kind<K>; answer: string; onChange: (answer: string) => void }

/** Remembers a half-finished board when the player looks at the map, or when the phone reloads the page. */
function useKept<T>(keep: string, initial: T): [T, (next: T) => void] {
  const key = `os.board.${keep}`;
  const [value, setValue] = useState<T>(() => { try { return JSON.parse(sessionStorage.getItem(key) ?? 'null') as T ?? initial; } catch { return initial; } });
  return [value, (next) => { setValue(next); try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* Private browsing. The board still works until the page closes. */ } }];
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export function ChallengeBoard({ board, parts, tries, keep, locked, canSubmit, blocked, onAnswer }: {
  board: Board; parts: PuzzleView['parts']; tries: Try[]; keep: string; locked: number; canSubmit: boolean; blocked: string;
  onAnswer: (answer: string) => Promise<{ correct?: boolean; note: string } | null>;
}) {
  const [answer, setAnswer] = useState('');
  const [note, setNote] = useState('');
  const [shake, setShake] = useState(0);
  const isLocked = locked > useMatchNow();
  const submit = async () => {
    const r = await onAnswer(answer);
    if (!r) return;
    feedback(r.correct ? 'win' : 'fail');
    setNote(r.correct ? '' : r.note);
    if (!r.correct) setShake((n) => n + 1);
  };
  const props = { parts, keep, answer, onChange: setAnswer };
  const surface = () => {
    switch (board.kind) {
      case 'laser': return <Laser board={board} {...props} />;
      case 'breaker': return <Breaker key={tries.length} board={board} {...props} tries={tries} canType={canSubmit} />;
      case 'cages': return <Cages board={board} {...props} />;
      case 'mines': return <Mines board={board} {...props} />;
      case 'blueprint': return <Blueprint board={board} {...props} />;
      case 'guards': return <Guards board={board} {...props} />;
      case 'rotor': return <Rotor board={board} {...props} />;
      case 'gates': return <Gates board={board} {...props} />;
      case 'liars': return <Liars board={board} {...props} />;
      case 'getaway': return <Getaway board={board} {...props} />;
    }
  };
  return (
    <div className={`arena ${board.kind}`}>
      <div key={shake} className={shake ? 'surface shake' : 'surface'}>{surface()}</div>
      {note && isLocked && <p className="verdict" role="status">{note}</p>}
      {canSubmit
        ? <Button kind="main" className="strike" disabled={!answer || isLocked} onClick={submit}>{isLocked ? <>Locked <Countdown to={locked} /></> : 'Submit'}</Button>
        : <p className="tell">{blocked}</p>}
    </div>
  );
}

/** Column letters and row numbers, so that players can name a square to each other. */
function Labels({ size, step, x = 0, y = 0 }: { size: number; step: number; x?: number; y?: number }) {
  return <g className="grid-labels" aria-hidden="true">{range(size).map((i) => <g key={i}><text x={x + (i + 0.5) * step} y={y - 10} textAnchor="middle">{String.fromCharCode(65 + i)}</text><text x={x - 14} y={y + (i + 0.5) * step + 8} textAnchor="middle">{i + 1}</text></g>)}</g>;
}
const tap = (run: () => void) => ({ role: 'button', tabIndex: 0, onClick: run, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run(); } } });
const BEAMS = ['#ff4d6d', '#3dfcb0', '#4db8ff'];

/* ---------- Laser vault ---------- */

function Laser({ board, parts, keep, onChange }: BoardProps<'laser'>) {
  const { size, entries } = board;
  const mine = new Map(parts.flatMap((p) => p.intel.map((d) => [d >> 1, { dir: (d & 1) as Mirror, role: p.role }] as const)));
  const [notes, setNotes] = useKept<number[]>(keep, []);
  const all = readMirrors([...notes, ...parts.flatMap((p) => p.intel)]);
  const beams = entries.map((p) => trace(size, all, p));
  const answer = beams.map((b) => portName(b.exit)).join('');
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const S = 100;
  const M = 76;
  const cycle = (cell: number) => {
    feedback('tap');
    const rest = notes.filter((d) => d >> 1 !== cell);
    const now = notes.find((d) => d >> 1 === cell);
    setNotes(now === undefined ? [...rest, cell * 2] : now % 2 === 0 ? [...rest, cell * 2 + 1] : rest);
  };
  const centre = (cell: number) => [M + (cell % size + 0.5) * S, M + (Math.floor(cell / size) + 0.5) * S] as const;
  const portAt = (port: number, out: number) => {
    const { x, y, dir } = portCell(port, size);
    const [dx, dy] = [[0, 1], [-1, 0], [0, -1], [1, 0]][dir]!;
    return [M + (x + 0.5) * S + dx! * (S / 2 + out), M + (y + 0.5) * S + dy! * (S / 2 + out)] as const;
  };
  const W = size * S + 2 * M;
  return (
    <>
      <svg viewBox={`0 0 ${W} ${W}`} className="board-svg" role="group" aria-label="Laser floor">
        {range(size ** 2).map((c) => {
          const [x, y] = centre(c);
          const own = mine.get(c);
          const dir = all.get(c);
          return (
            <g key={c} className={own ? `cell own role-${own.role}` : dir === undefined ? 'cell' : 'cell note'} {...(own ? {} : tap(() => cycle(c)))} aria-label={`${cellName(c, size)}: ${dir === undefined ? 'no mirror' : dir ? 'leans left \\' : 'leans right /'}${own ? ', yours' : ''}`}>
              <rect x={x - S / 2 + 3} y={y - S / 2 + 3} width={S - 6} height={S - 6} rx="10" />
              <text className="cell-name" x={x - 40} y={y - 24}>{cellName(c, size)}</text>
              {dir !== undefined && <path className="mirror" d={dir ? `M${x - 32} ${y - 32}l64 64` : `M${x - 32} ${y + 32}l64-64`} />}
            </g>
          );
        })}
        <g pointerEvents="none">
          {beams.map((b, i) => {
            const points = [portAt(entries[i]!, 26), ...b.cells.map(centre), portAt(b.exit, 14)].map((p) => p.join(',')).join(' ');
            return <g key={i} style={{ '--beam': BEAMS[i] } as CSSProperties}><polyline className="beam-glow" points={points} /><polyline className="beam" points={points} /></g>;
          })}
          {range(size * 4).map((p) => {
            const [x, y] = portAt(p, 42);
            const into = entries.indexOf(p);
            const out = beams.findIndex((b) => b.exit === p);
            return (
              <g key={p} className={into >= 0 ? 'port in' : out >= 0 ? 'port out' : 'port'} style={{ '--beam': BEAMS[into >= 0 ? into : out] } as CSSProperties}>
                <circle cx={x} cy={y} r="26" /><text x={x} y={y + 11} textAnchor="middle">{into >= 0 ? into + 1 : portName(p)}</text>
              </g>
            );
          })}
        </g>
      </svg>
      <p className="how">Tap a square to add a teammate’s mirror. Tap again to lean it the other way.</p>
      <p className="readout">{beams.map((b, i) => <span key={i} style={{ '--beam': BEAMS[i] } as CSSProperties}><i>{i + 1}</i>{portName(b.exit)}</span>)}</p>
    </>
  );
}

/* ---------- Code breaker ---------- */

function Breaker({ board, tries, canType, answer, onChange }: BoardProps<'breaker'> & { tries: Try[]; canType: boolean }) {
  const [typed, setTyped] = useState('');
  useEffect(() => { onChange(typed.length === board.slots ? typed : ''); }, [typed, board.slots, onChange]);
  const press = (d: string) => { if (typed.length < board.slots) { feedback('tap'); setTyped(typed + d); } };
  return (
    <div className="lock">
      <ol className="tries" aria-label="Tries so far">
        {range(board.tries).map((i) => {
          const t = tries[i];
          const current = i === tries.length && canType;
          const digits = t?.code ?? (current ? typed : '');
          return (
            <li key={i} className={t ? 'used' : i === tries.length ? 'current' : ''}>
              <span className="nth">{i + 1}</span>
              <span className="slots">{range(board.slots).map((s) => <b key={s}>{digits[s] ?? ''}</b>)}</span>
              <span className="pegs" aria-label={t ? `${t.exact} in place, ${t.near} in the wrong place` : undefined}>{range(board.slots).map((s) => <i key={s} className={!t ? '' : s < t.exact ? 'exact' : s < t.exact + t.near ? 'near' : 'none'} />)}</span>
            </li>
          );
        })}
      </ol>
      <p className="how peg-key"><i className="exact" />Right place <i className="near" />Right digit, wrong place</p>
      {canType && (
        <div className="keypad" role="group" aria-label="Keypad">
          {range(board.digits).map((d) => <button key={d} type="button" onClick={() => press(String(d + 1))}>{d + 1}</button>)}
          <button type="button" className="wipe" onClick={() => setTyped(typed.slice(0, -1))} disabled={!answer && !typed} aria-label="Delete"><Icon name="back" size={24} /></button>
        </div>
      )}
    </div>
  );
}

/* ---------- What the grid boards share ---------- */

const S = 100;
const xy = (c: number, size: number) => ({ x: (c % size) * S, y: Math.floor(c / size) * S });
/** What this player holds, with the role it belongs to: usually their own, sometimes that of a teammate who is away. */
const owned = <T,>(parts: PuzzleView['parts'], read: (d: number) => readonly [number, T]) => new Map(parts.flatMap((p) => p.intel.map((d) => { const [key, value] = read(d); return [key, { value, role: p.role }] as const; })));
const pair = (d: number) => [Math.floor(d / 10), d % 10] as const;

/** A square floor that can be tapped, with its letters and numbers along the edge. */
function Grid({ size, label, left = 30, top = 36, cell, onTap, onDrag, children }: {
  size: number; label: string; left?: number; top?: number; onTap: (c: number) => void; onDrag?: (e: ReactPointerEvent) => void; children?: ReactNode;
  cell: (c: number) => { className?: string; says?: string; fill?: string; draw?: ReactNode };
}) {
  return (
    <svg viewBox={`${-left} ${-top} ${size * S + left + 6} ${size * S + top + 6}`} className="board-svg grid" role="group" aria-label={label} onPointerMove={onDrag}>
      <Labels size={size} step={S} />
      {range(size ** 2).map((c) => {
        const { x, y } = xy(c, size);
        const { className = '', says, fill, draw } = cell(c);
        return (
          <g key={c} data-cell={c} className={`sq ${className}`} transform={`translate(${x} ${y})`} {...tap(() => onTap(c))} aria-label={`${cellName(c, size)}${says ? `, ${says}` : ''}`}>
            <rect x="2" y="2" width="96" height="96" rx="8" style={fill ? { fill } : undefined} />{draw}
          </g>
        );
      })}
      {children}
    </svg>
  );
}

/** Thick lines between squares that belong to different groups. */
function Borders({ size, groups }: { size: number; groups: number[] }) {
  const d = groups.map((g, c) => {
    const { x, y } = xy(c, size);
    return (c % size === size - 1 || groups[c + 1] !== g ? `M${x + S} ${y}v${S}` : '') + (c >= size * (size - 1) || groups[c + size] !== g ? `M${x} ${y + S}h${S}` : '') + (c % size === 0 ? `M${x} ${y}v${S}` : '') + (c < size ? `M${x} ${y}h${S}` : '');
  }).join('');
  return <path className="borders" d={d} pointerEvents="none" />;
}

function Switch<T extends string>({ value, options, onChange }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return <div className="switch" role="group" aria-label="What a tap does">{options.map(([id, name]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{name}</button>)}</div>;
}

function Keys({ keys, onKey, onWipe, label }: { keys: readonly string[]; onKey: (k: string) => void; onWipe: () => void; label: string }) {
  return (
    <div className={`keypad ${keys.length > 9 ? 'many' : ''}`} role="group" aria-label={label}>
      {keys.map((k) => <button key={k} type="button" onClick={() => { feedback('tap'); onKey(k); }}>{k}</button>)}
      <button type="button" className="wipe" onClick={() => { feedback('tap'); onWipe(); }} aria-label="Delete"><Icon name="back" size={24} /></button>
    </div>
  );
}
type Notes = Record<string, string>;
const put = (notes: Notes, key: number, value: string): Notes => { const { [String(key)]: _, ...rest } = notes; return value ? { ...rest, [key]: value } : rest; };
const digits = (from: number, to: number) => range(to - from + 1).map((i) => String(from + i));
const ones = (cells: boolean[]) => cells.map(Number).join('');

/* ---------- Vault sums ---------- */

function Cages({ board, parts, keep, onChange }: BoardProps<'cages'>) {
  const { size, cages } = board;
  const [grid, setGrid] = useKept<Notes>(`${keep}.grid`, {});
  const [notes, setNotes] = useKept<Notes>(`${keep}.notes`, {});
  const [at, setAt] = useState<number | null>(null);
  const [mode, setMode] = useState<'fill' | 'note'>('fill');
  const mine = owned(parts, (d) => { const c = readCage(d); return [c.cage, `${c.total}${OPERATIONS[c.op]}`]; });
  const answer = range(size ** 2).every((c) => grid[c]) ? range(size ** 2).map((c) => grid[c]).join('') : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const twice = (c: number) => grid[c] && range(size ** 2).some((o) => o !== c && grid[o] === grid[c] && (o % size === c % size || Math.floor(o / size) === Math.floor(c / size)));
  const cage = at === null ? null : cages[at]!;
  return (
    <>
      <Switch value={mode} onChange={setMode} options={[['fill', 'Fill numbers'], ['note', 'Note a total']]} />
      <Grid size={size} label="Vault grid" onTap={(c) => { feedback('tap'); setAt(c); }} cell={(c) => {
        const first = cages.indexOf(cages[c]!) === c;
        const own = mine.get(cages[c]!);
        const total = own?.value ?? notes[cages[c]!];
        return {
          className: `${mode === 'note' ? (cage === cages[c] ? 'picked' : '') : at === c ? 'picked' : ''} ${own ? `own role-${own.role}` : ''} ${twice(c) ? 'clash' : ''}`,
          says: [grid[c] ?? 'empty', first && total].filter(Boolean).join(', '),
          draw: <>{first && total && <text className="corner" x="9" y="30">{total}</text>}<text className="value" x="50" y="80" textAnchor="middle">{grid[c]}</text></>,
        };
      }}><Borders size={size} groups={cages} /></Grid>
      {mode === 'fill'
        ? <Keys label="Numbers" keys={digits(1, size)} onKey={(k) => at !== null && setGrid(put(grid, at, k))} onWipe={() => at !== null && setGrid(put(grid, at, ''))} />
        : <Keys label="Total" keys={[...digits(0, 9), ...OPERATIONS]} onKey={(k) => cage !== null && !mine.has(cage) && setNotes(put(notes, cage, ((notes[cage] ?? '') + k).slice(0, 5)))} onWipe={() => cage !== null && setNotes(put(notes, cage, (notes[cage] ?? '').slice(0, -1)))} />}
      <p className="how">{at === null ? 'Tap a square first.' : mode === 'fill' ? 'Yours are in colour. A number turns red when it repeats in its row or column.' : 'Type a teammate’s total for this block, such as 12×.'}</p>
    </>
  );
}

/* ---------- Minefield ---------- */

const MINE = <g className="mine"><circle cx="50" cy="52" r="24" /><path d="M50 16v14M50 74v14M14 52h14M72 52h14M25 27l10 10M65 67l10 10M75 27 65 37M35 67 25 77" /><circle className="shine" cx="42" cy="44" r="6" /></g>;

function Mines({ board, parts, keep, onChange }: BoardProps<'mines'>) {
  const { size, mines } = board;
  const [marks, setMarks] = useKept<Notes>(`${keep}.marks`, {});
  const [notes, setNotes] = useKept<Notes>(`${keep}.notes`, {});
  const [at, setAt] = useState<number | null>(null);
  const [mode, setMode] = useState<'mark' | 'note'>('mark');
  const mine = owned(parts, pair);
  const isMine = (c: number) => marks[c] === 'x' && !mine.has(c) && !notes[c];
  const count = range(size ** 2).filter(isMine).length;
  const answer = count === mines ? ones(range(size ** 2).map(isMine)) : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const press = (c: number) => {
    feedback('tap');
    setAt(c);
    if (mode === 'mark' && !mine.has(c) && !notes[c]) setMarks(put(marks, c, marks[c] === 'x' ? 'o' : marks[c] === 'o' ? '' : 'x'));
  };
  return (
    <>
      <Switch value={mode} onChange={setMode} options={[['mark', 'Mark mines'], ['note', 'Note a number']]} />
      <Grid size={size} label="Minefield" onTap={press} cell={(c) => {
        const own = mine.get(c);
        const n = own?.value ?? (notes[c] ? Number(notes[c]) : undefined);
        const over = n !== undefined && around(size, c).filter(isMine).length > n;
        return {
          className: `${own ? `own role-${own.role}` : n !== undefined ? 'noted' : isMine(c) ? 'mined' : ''} ${mode === 'note' && at === c ? 'picked' : ''} ${over ? 'clash' : ''}`,
          says: n !== undefined ? String(n) : isMine(c) ? 'mine' : marks[c] === 'o' ? 'safe' : 'unknown',
          draw: n !== undefined ? <text className="value" x="50" y="70" textAnchor="middle">{n}</text> : isMine(c) ? MINE : marks[c] === 'o' ? <circle className="safe-dot" cx="50" cy="50" r="10" /> : null,
        };
      }} />
      {mode === 'note' && <Keys label="Numbers" keys={digits(0, 8)} onKey={(k) => at !== null && !mine.has(at) && setNotes(put(notes, at, k))} onWipe={() => at !== null && setNotes(put(notes, at, ''))} />}
      <p className="how"><strong>{count}</strong> of {mines} mines marked. {mode === 'mark' ? 'Tap once for a mine, twice for safe.' : 'Tap a square, then the number a teammate reads out.'}</p>
    </>
  );
}

/* ---------- Blueprint ---------- */

function Blueprint({ board, parts, keep, onChange }: BoardProps<'blueprint'>) {
  const { size } = board;
  const [ink, setInk] = useKept<Notes>(`${keep}.ink`, {});
  const [notes, setNotes] = useKept<Notes>(`${keep}.notes`, {});
  const [line, setLine] = useState<number | null>(null);
  const roles = new Map(parts.flatMap((p) => [...readLines(p.intel).keys()].map((l) => [l, p.role] as const)));
  const mine = readLines(parts.flatMap((p) => p.intel));
  const filled = range(size ** 2).map((c) => ink[c] === 'x');
  const code = (l: number) => mine.get(l) ?? notes[l] ?? '';
  const fits = (l: number) => blocks(lineCells(l, size).map((c) => filled[c]!)) === code(l);
  const known = range(size * 2).filter(code);
  const answer = filled.includes(true) && known.every(fits) ? ones(filled) : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const pick = (l: number) => { feedback('tap'); setLine(l === line ? null : l); };
  return (
    <>
      <Grid size={size} label="Blueprint" left={190} top={200} onTap={(c) => { feedback('tap'); setInk(put(ink, c, ink[c] === 'x' ? 'o' : ink[c] === 'o' ? '' : 'x')); }} cell={(c) => ({
        className: filled[c] ? 'inked' : line !== null && lineCells(line, size).includes(c) ? 'in-line' : '',
        says: filled[c] ? 'filled' : ink[c] === 'o' ? 'gap' : 'empty',
        draw: ink[c] === 'o' ? <path className="gap" d="m36 36 28 28M64 36 36 64" /> : null,
      })}>
        {range(size * 2).map((l) => {
          const row = l < size;
          const i = row ? l : l - size;
          return (
            <g key={l} className={`line-code ${roles.has(l) ? `own role-${roles.get(l)}` : ''} ${line === l ? 'picked' : ''} ${code(l) && fits(l) ? 'fits' : ''}`} {...tap(() => pick(l))} aria-label={`${lineName(l, size)}: ${code(l) ? [...code(l)].join(' ') : 'unknown'}`}>
              {row ? <rect x="-188" y={i * S + 6} width="152" height="88" rx="10" /> : <rect x={i * S + 6} y="-198" width="88" height="160" rx="10" />}
              {row ? <text x="-112" y={i * S + 66} textAnchor="middle">{[...code(l)].join(' ') || '?'}</text>
                : [...(code(l) || '?')].map((d, n, all) => <text key={n} x={i * S + 50} y={-42 - (all.length - 1 - n) * 38} textAnchor="middle">{d}</text>)}
            </g>
          );
        })}
      </Grid>
      {line !== null && !mine.has(line) && <Keys label={lineName(line, size)} keys={digits(1, size)} onKey={(k) => setNotes(put(notes, line, ((notes[line] ?? '') + k).slice(0, 4)))} onWipe={() => setNotes(put(notes, line, (notes[line] ?? '').slice(0, -1)))} />}
      <p className="how">{line !== null && !mine.has(line) ? `Type the code for ${lineName(line, size).toLowerCase().replace(/[a-z]$/, (c) => c.toUpperCase())}.` : <><strong>{known.filter(fits).length}</strong> of {size * 2} lines fit. Tap a “?” to note a teammate’s line. Tap a square once to fill it, twice for a gap.</>}</p>
    </>
  );
}

/* ---------- Guard posts ---------- */

const AREA_FILLS = ['#3d6fd6', '#b8447f', '#2f8f6b', '#a8702a', '#6d4fc4', '#2b8ba8', '#8f3a3a', '#6f7f2c', '#5b6280'];
const GUARD = <path className="guard" d="M50 14a15 15 0 0 1 15 15v3h6v7H29v-7h6v-3a15 15 0 0 1 15-15ZM36 42h28a14 14 0 0 1-28 0ZM22 86c0-18 12-26 28-26s28 8 28 26z" />;

function Guards({ board, parts, keep, onChange }: BoardProps<'guards'>) {
  const { size, areas } = board;
  const [marks, setMarks] = useKept<Notes>(keep, {});
  const mine = new Map(parts.flatMap((p) => p.intel.map((c) => [c, p.role] as const)));
  const posts = range(size ** 2).filter((c) => marks[c] === 'x' && !mine.has(c));
  const clashes = (c: number) => posts.some((o) => o !== c && (o % size === c % size || Math.floor(o / size) === Math.floor(c / size) || areas[o] === areas[c] || around(size, c).includes(o)));
  const clean = !posts.some(clashes);
  const answer = posts.length === size && clean ? posts.map((c) => (c % size) + 1).join('') : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  return (
    <>
      <Grid size={size} label="Guard plan" onTap={(c) => { if (mine.has(c)) return; feedback('tap'); setMarks(put(marks, c, marks[c] === 'o' ? 'x' : marks[c] === 'x' ? '' : 'o')); }} cell={(c) => {
        const role = mine.get(c);
        const post = posts.includes(c);
        return {
          fill: AREA_FILLS[areas[c]!], className: `area ${role ? `own role-${role}` : ''} ${post && clashes(c) ? 'clash' : ''}`,
          says: role ? 'must stay empty' : post ? 'guard' : marks[c] === 'o' ? 'crossed out' : `area ${areas[c]! + 1}`,
          draw: role || marks[c] === 'o' ? <path className="gap" d="m32 32 36 36M68 32 32 68" /> : post ? GUARD : null,
        };
      }}><Borders size={size} groups={areas} /></Grid>
      <p className="how"><strong>{posts.length}</strong> of {size} guards posted. {clean ? 'Tap once to cross out a square, twice to post a guard.' : 'Two guards are in the same row, column or area, or they touch.'}</p>
    </>
  );
}

/* ---------- Cipher machine ---------- */

const LETTERS = range(26).map((i) => String.fromCharCode(65 + i));

function Rotor({ board, parts, keep, onChange }: BoardProps<'rotor'>) {
  const { text } = board;
  const n = text.length;
  const [cells, setCells] = useKept<Notes>(keep, {});
  const [at, setAt] = useState(0);
  const row = (r: number) => range(n).map((i) => cells[r * n + i] ?? '');
  const answer = row(3).every(Boolean) ? row(3).join('') : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const owner = new Map(parts.map((p) => [Number(/^Step (\d)/.exec(p.text)?.[1]) - 1, p.role]));
  const type = (k: string) => { feedback('tap'); setCells(put(cells, at, k)); setAt(Math.min(n * 4 - 1, at + 1)); };
  return (
    <>
      <div className="rotor" style={{ '--n': n } as CSSProperties}>
        <div className="rotor-row given"><b>In</b>{[...text].map((c, i) => <span key={i}><small>{i + 1}</small>{c}</span>)}</div>
        {range(4).map((r) => (
          <div key={r} className={`rotor-row ${owner.has(r) ? `own role-${owner.get(r)}` : ''} ${Math.floor(at / n) === r ? 'now' : ''}`} role="group" aria-label={`After step ${r + 1}`}>
            <b>{r + 1}</b>
            {row(r).map((c, i) => <button key={i} type="button" aria-pressed={at === r * n + i} onClick={() => setAt(r * n + i)} aria-label={`Step ${r + 1}, letter ${i + 1}: ${c || 'empty'}`}>{c}</button>)}
          </div>
        ))}
      </div>
      <p className="how">Row {Math.floor(at / n) + 1} is the message after step {Math.floor(at / n) + 1}. The last row is your answer.</p>
      <div className="alphabet" role="group" aria-label="Letters">
        {LETTERS.map((c, i) => <button key={c} type="button" onClick={() => type(c)} aria-label={c}>{c}<small>{i + 1}</small></button>)}
        <button type="button" className="wipe" aria-label="Delete" onClick={() => { feedback('tap'); const to = cells[at] ? at : Math.max(0, at - 1); setCells(put(cells, to, '')); setAt(to); }}><Icon name="back" size={22} /></button>
      </div>
    </>
  );
}

/* ---------- Logic gates ---------- */

function Gates({ board, parts, keep, onChange }: BoardProps<'gates'>) {
  const { switches, gates, rows, lamps } = board;
  const [on, setOn] = useKept<Notes>(`${keep}.on`, {});
  const [notes, setNotes] = useKept<Notes>(`${keep}.types`, {});
  const mine = owned(parts, pair);
  const types = new Map([...Object.entries(notes).map(([k, v]) => [Number(k), Number(v)] as const), ...readPairs(parts.flatMap((p) => p.intel))]);
  const states = range(switches).map((i) => on[i] === '1');
  const all = signals(board, types, states);
  const lit = lamps.filter((l) => all[l]).length;
  const answer = lit === lamps.length ? ones(states) : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const W = Math.max(switches, ...rows) * 112;
  const ROW = 178;
  const spread = (i: number, count: number) => ((i + 0.5) * W) / count;
  // Where each signal comes out: the switches along the top, then the gates row by row.
  const spots: { x: number; y: number }[] = range(switches).map((i) => ({ x: spread(i, switches), y: 92 }));
  rows.forEach((count, r) => range(count).forEach((i) => spots.push({ x: spread(i, count), y: 92 + (r + 1) * ROW })));
  const state = (s: number) => (all[s] === null ? 'unsure' : all[s] ? 'on' : 'off');
  const H = 92 + rows.length * ROW + 110;
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="board-svg" role="group" aria-label="Switch panel">
        {gates.map(([a, b], g) => [a, b].map((from, k) => {
          const to = spots[switches + g]!;
          const start = spots[from]!;
          const x = to.x + (k ? 22 : -22);
          const y = to.y - 78;
          return <path key={`${g}.${k}`} className={`wire-line ${state(from)}`} d={`M${start.x} ${start.y}C${start.x} ${start.y + 60} ${x} ${y - 60} ${x} ${y}`} />;
        }))}
        {lamps.map((l, i) => { const p = spots[l]!; return <g key={l} className={`bulb ${state(l)}`}><path className={`wire-line ${state(l)}`} d={`M${p.x} ${p.y}v24`} /><circle cx={p.x} cy={p.y + 56} r="32" /><text x={p.x} y={p.y + 66} textAnchor="middle">{all[l] === null ? '?' : all[l] ? 'ON' : 'OFF'}</text><title>{`Lamp ${i + 1}`}</title></g>; })}
        {range(switches).map((i) => { const p = spots[i]!; return (
          <g key={i} className={`toggle ${state(i)}`} {...tap(() => { feedback('tap'); setOn(put(on, i, on[i] ? '' : '1')); })} aria-label={`Switch ${LETTERS[i]}, ${states[i] ? 'on' : 'off'}`}>
            <rect className="touch" x={p.x - 54} y="0" width="108" height="100" /><rect x={p.x - 40} y="8" width="80" height="84" rx="16" /><rect className="knob" x={p.x - 28} y={states[i] ? 18 : 50} width="56" height="32" rx="9" /><text x={p.x} y={states[i] ? 82 : 42} textAnchor="middle">{LETTERS[i]}</text>
          </g>
        ); })}
        {gates.map((_, g) => {
          const p = spots[switches + g]!;
          const own = mine.get(g);
          const type = types.get(g);
          return (
            <g key={g} className={`gate ${own ? `own role-${own.role}` : type === undefined ? 'blank' : ''}`} {...(own ? {} : tap(() => { feedback('tap'); setNotes(put(notes, g, type === undefined ? '0' : type === GATES.length - 1 ? '' : String(type + 1))); }))} aria-label={`Gate ${g + 1}: ${type === undefined ? 'unknown' : GATES[type]}${own ? ', yours' : ''}`}>
              <rect x={p.x - 52} y={p.y - 78} width="104" height="78" rx="14" />
              <text className="nth" x={p.x} y={p.y - 50} textAnchor="middle">{g + 1}</text>
              <text x={p.x} y={p.y - 14} textAnchor="middle">{type === undefined ? '?' : GATES[type]}</text>
            </g>
          );
        })}
      </svg>
      <p className="how"><strong>{lit}</strong> of {lamps.length} lamps lit. Tap a gate marked “?” until it shows what a teammate reads out.</p>
      <dl className="gate-key">{GATES.map((g, i) => <div key={g}><dt>{g}</dt><dd>{GATE_RULES[i]}</dd></div>)}</dl>
    </>
  );
}

/* ---------- Interrogation ---------- */

function Liars({ board, keep, onChange }: BoardProps<'liars'>) {
  const { suspects, liars } = board;
  const [calls, setCalls] = useKept<Notes>(keep, {});
  const count = suspects.filter((_, i) => calls[i] === 'x').length;
  const answer = suspects.every((_, i) => calls[i]) && (liars === null || count === liars) ? ones(suspects.map((_, i) => calls[i] === 'x')) : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  return (
    <>
      <div className="suspects" role="group" aria-label="Suspects">
        {suspects.map((name, i) => (
          <button key={name} type="button" className={calls[i] === 'x' ? 'liar' : calls[i] === 'o' ? 'honest' : ''} onClick={() => { feedback('tap'); setCalls(put(calls, i, calls[i] === 'x' ? 'o' : calls[i] === 'o' ? '' : 'x')); }} aria-label={`${name}: ${calls[i] === 'x' ? 'liar' : calls[i] === 'o' ? 'honest' : 'undecided'}`}>
            <Agent name={name} /><span>{calls[i] === 'x' ? 'Liar' : calls[i] === 'o' ? 'Honest' : '?'}</span>
          </button>
        ))}
      </div>
      <p className="how"><strong>{count}</strong> {liars === null ? 'called liars' : `of ${liars} liars found`}. Tap once for a liar, twice for honest.</p>
    </>
  );
}

/** A codename with a mask of its own, made from its letters so it looks the same on every phone. */
function Agent({ name }: { name: string }) {
  const n = name.charCodeAt(0) - 65;
  const hats: ReactNode[] = [<path key="h" d="M10 22 32 4l22 18z" />, <path key="h" d="M8 22h48v-5H46L42 5H22l-4 12H8z" />, <path key="h" d="M14 22C14 4 50 4 50 22z" />, <path key="h" d="m12 22 4-16 8 9 8-12 8 12 8-9 4 16z" />];
  return (
    <span className="agent" style={{ '--hue': `${(n * 47) % 360}` } as CSSProperties}>
      <svg viewBox="0 0 64 60" aria-hidden="true">{hats[n % 4]}<path className="face" d="M14 22h36v14c0 13-8 20-18 20s-18-7-18-20z" /><path className="mask" d={n % 3 === 0 ? 'M16 28h32v9H36l-4-4-4 4H16z' : n % 3 === 1 ? 'M17 28h12v9H17zM35 28h12v9H35zM29 31h6v3h-6z' : 'M16 27h32l-5 11H21z'} /></svg>
      <b>{name}</b>
    </span>
  );
}

/* ---------- Getaway route ---------- */

function Getaway({ board, parts, keep, onChange }: BoardProps<'getaway'>) {
  const { size, from, to, budget } = board;
  const [notes, setNotes] = useKept<Notes>(`${keep}.notes`, {});
  const [path, setPath] = useKept<number[]>(`${keep}.path`, [from]);
  const [at, setAt] = useState<number | null>(null);
  const [mode, setMode] = useState<'note' | 'route'>('note');
  const mine = owned(parts, pair);
  const costs = new Map([...Object.entries(notes).map(([k, v]) => [Number(k), Number(v)] as const), ...readPairs(parts.flatMap((p) => p.intel))]);
  const cost = routeCost(path, costs);
  const unknown = path.slice(1).filter((c) => !costs.has(c)).length;
  const step = (a: number, b: number) => (b === a - size ? 0 : b === a + 1 && b % size ? 1 : b === a + size ? 2 : b === a - 1 && a % size ? 3 : -1);
  const arrived = path.at(-1) === to;
  const answer = arrived && !unknown && cost <= budget ? path.slice(1).map((c, i) => MOVES[step(path[i]!, c)]).join('') : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const visit = (c: number, dragging: boolean) => {
    const known = path.indexOf(c);
    if (known >= 0) { if (known < path.length - 1) setPath(path.slice(0, known + 1)); else if (!dragging && path.length > 1) setPath(path.slice(0, -1)); return; }
    if (step(path.at(-1)!, c) < 0) return;
    feedback('tap');
    setPath([...path, c]);
  };
  const drag = (e: ReactPointerEvent) => {
    if (mode !== 'route' || !e.buttons) return;
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-cell]')?.getAttribute('data-cell');
    if (cell && Number(cell) !== path.at(-1)) visit(Number(cell), true);
  };
  return (
    <>
      <Switch value={mode} onChange={setMode} options={[['note', 'Note a toll'], ['route', 'Drive']]} />
      <Grid size={size} label="City streets" onDrag={drag} onTap={(c) => { if (mode === 'route') visit(c, false); else { feedback('tap'); setAt(c); } }} cell={(c) => {
        const own = mine.get(c);
        const toll = costs.get(c);
        return {
          className: `street ${own ? `own role-${own.role}` : toll === undefined ? '' : 'noted'} ${mode === 'note' && at === c ? 'picked' : ''} ${path.includes(c) ? 'on-path' : ''}`,
          says: [c === from ? 'start' : c === to ? 'exit' : '', toll === undefined ? '' : `toll ${toll}`, path.includes(c) ? 'on your way' : ''].filter(Boolean).join(', '),
          draw: <>
            {c === from && <path className="car" d="M20 62V48l12-20h36l12 20v14h-8a9 9 0 0 1-18 0h-8a9 9 0 0 1-18 0zM36 35l-7 13h18V35zm17 0v13h18l-7-13z" fillRule="evenodd" />}
            {c === to && <text className="exit" x="50" y="26" textAnchor="middle">EXIT</text>}
            {c !== from && <text className="value" x="50" y={c === to ? 78 : 70} textAnchor="middle">{toll ?? ''}</text>}
          </>,
        };
      }}><polyline className="way" points={path.map((c) => { const p = xy(c, size); return `${p.x + S / 2},${p.y + S / 2}`; }).join(' ')} pointerEvents="none" /></Grid>
      {mode === 'note' && <Keys label="Tolls" keys={digits(1, 9)} onKey={(k) => at !== null && at !== from && !mine.has(at) && setNotes(put(notes, at, k))} onWipe={() => at !== null && setNotes(put(notes, at, ''))} />}
      <p className={`meter-line ${cost > budget ? 'over' : ''}`}><span>Tolls so far</span><strong>{cost}{unknown > 0 && ' + ?'}</strong><span>of {budget}</span></p>
      <p className="how">{mode === 'note' ? 'Tap a square, then the toll a teammate reads out.' : arrived ? (unknown ? 'You do not know every toll on this way yet.' : cost > budget ? 'Too expensive. Tap an earlier square to go back.' : 'You made it out within the budget.') : 'Slide or tap from the car to the exit. Tap your way to go back.'}</p>
    </>
  );
}
