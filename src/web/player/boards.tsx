import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { cellName, lampsToText, MOVES, portCell, portName, powered, pressLamp, readDigit, readMirrors, trace, turnTile } from '../../shared/boards.ts';
import type { Board, Mirror, Try } from '../../shared/boards.ts';
import { ROLES, ROLE_INFO } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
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
      case 'circuit': return <Circuit board={board} {...props} />;
      case 'lights': return <Lights board={board} {...props} />;
      case 'breaker': return <Breaker key={tries.length} board={board} {...props} tries={tries} canType={canSubmit} />;
      case 'echo': return <Echo board={board} {...props} />;
      case 'cameras': return <Cameras board={board} {...props} />;
      case 'lineup': return <Lineup board={board} {...props} />;
      case 'display': return <Display board={board} {...props} />;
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

/* ---------- Power grid ---------- */

function Circuit({ board, keep, onChange }: BoardProps<'circuit'>) {
  const { size, tiles, source } = board;
  const [turns, setTurns] = useKept<number[]>(keep, tiles.map(() => 0));
  const live = powered(size, tiles.map((m, i) => turnTile(m, turns[i]!)), source);
  const full = live.size === tiles.length;
  const answer = full ? turns.map((t) => t % 4).join('') : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const S = 100;
  const turn = (i: number) => { feedback('tap'); setTurns(turns.map((t, n) => (n === i ? t + 1 : t))); };
  return (
    <>
      <svg viewBox={`-30 -36 ${size * S + 36} ${size * S + 42}`} className="board-svg" role="group" aria-label="Power grid">
        <Labels size={size} step={S} />
        {tiles.map((m, i) => (
          <g key={i} className={`tile ${live.has(i) ? 'live' : ''}`} transform={`translate(${(i % size) * S} ${Math.floor(i / size) * S})`} {...tap(() => turn(i))} aria-label={`${cellName(i, size)}, ${live.has(i) ? 'powered' : 'dark'}`}>
            <rect x="3" y="3" width="94" height="94" rx="10" />
            <g className="wire" style={{ transform: `rotate(${turns[i]! * 90}deg)` }}>
              <path d={[m & 1 && 'M50 50V4', m & 2 && 'M50 50H96', m & 4 && 'M50 50V96', m & 8 && 'M50 50H4'].filter(Boolean).join('')} />
              <circle cx="50" cy="50" r={[1, 2, 4, 8].includes(m) ? 19 : 9} />
            </g>
            {i === source && <path className="bolt-mark" d="M56 20 30 56h16l-4 26 28-38H53z" />}
          </g>
        ))}
      </svg>
      <p className="how"><strong>{live.size}</strong> of {tiles.length} tiles have power</p>
    </>
  );
}

/* ---------- Blackout ---------- */

function Lights({ board, parts, keep, onChange }: BoardProps<'lights'>) {
  const { size } = board;
  const [pressed, setPressed] = useKept<number[]>(keep, []);
  let on: Set<number> = new Set(board.on);
  for (const c of pressed) on = pressLamp(size, on, c);
  // Pressing a switch twice changes nothing, so only the odd ones count.
  const answer = on.size === 0 ? lampsToText(range(size ** 2).filter((c) => pressed.filter((x) => x === c).length % 2)) : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const known = parts.map((p) => p.text.split(' ')[0]);
  return (
    <>
      <div className="lamps" style={{ '--n': size } as CSSProperties} role="group" aria-label="Lamps">
        {range(size ** 2).map((c) => {
          const name = cellName(c, size);
          return <button key={c} type="button" className={`${on.has(c) ? 'on' : ''} ${known.includes(name) ? 'known' : ''}`} onClick={() => { feedback('tap'); setPressed([...pressed, c]); }} aria-label={`${name}, ${on.has(c) ? 'on' : 'off'}`}><span>{name}</span></button>;
        })}
      </div>
      <div className="row apart"><p className="how"><strong>{on.size}</strong> still lit. {pressed.length} pressed</p>
        <div className="row"><Button className="small" disabled={!pressed.length} onClick={() => setPressed(pressed.slice(0, -1))}>Undo</Button><Button className="small" disabled={!pressed.length} onClick={() => setPressed([])}>Reset</Button></div></div>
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

/* ---------- Echo chamber ---------- */

const GAP_BEATS = 3;

function Echo({ board, parts, keep, onChange }: BoardProps<'echo'>) {
  const { beats, stepMs } = board;
  const [row, setRow] = useKept<(number | null)[]>(keep, Array(beats).fill(null));
  const [at, setAt] = useState(0);
  const [beat, setBeat] = useState(-1);
  const heard = useRef(parts);
  useEffect(() => { heard.current = parts; }, [parts]);
  useEffect(() => {
    const started = performance.now();
    const timer = setInterval(() => {
      const b = Math.floor((performance.now() - started) / stepMs) % (beats + GAP_BEATS);
      setBeat((old) => {
        if (old !== b && heard.current.some((p) => p.intel.includes(b))) feedback('beat');
        return b;
      });
    }, 40);
    return () => clearInterval(timer);
  }, [beats, stepMs]);
  const answer = row.includes(null) ? '' : row.join('');
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const sounding = parts.filter((p) => p.intel.includes(beat));
  const fill = (v: number) => {
    feedback('tap');
    setRow(row.map((old, i) => (i === at ? v : old)));
    setAt((at + 1) % beats);
  };
  return (
    <>
      <div className="speaker">
        {parts.map((p) => <span key={p.role} className={`pad role-${p.role} ${sounding.includes(p) ? 'hit' : ''}`}><Icon name={p.role} size={54} /></span>)}
        <span className="beat-count" aria-hidden="true">{beat < beats && beat >= 0 ? beat + 1 : '·'}</span>
      </div>
      <div className="beat-lamps" aria-hidden="true">{range(beats).map((i) => <i key={i} className={i === beat ? 'now' : ''} />)}</div>
      <div className="beat-slots" role="group" aria-label="Beats in order">
        {row.map((v, i) => <button key={i} type="button" aria-pressed={i === at} className={v ? `role-${ROLES[v - 1]}` : v === 0 ? 'silent' : ''} onClick={() => setAt(i)} aria-label={`Beat ${i + 1}: ${v === null ? 'empty' : v ? ROLE_INFO[ROLES[v - 1]!].name : 'silent'}`}><small>{i + 1}</small>{v ? <Icon name={ROLES[v - 1]!} size={22} /> : v === 0 ? '–' : ''}</button>)}
      </div>
      <div className="beat-keys" role="group" aria-label="Whose beat is it?">
        {ROLES.map((r, i) => <button key={r} type="button" className={`role-${r}`} onClick={() => fill(i + 1)} aria-label={ROLE_INFO[r].name}><Icon name={r} size={30} /><span>{ROLE_INFO[r].name.replace('The ', '')}</span></button>)}
        <button type="button" className="silent" onClick={() => fill(0)}><b>–</b><span>Silent</span></button>
      </div>
    </>
  );
}

/* ---------- Camera run ---------- */

function Cameras({ board, parts, keep, onChange }: BoardProps<'cameras'>) {
  const { size, from, to } = board;
  const mine = new Map(parts.flatMap((p) => p.intel.map((c) => [c, p.role] as const)));
  const [marks, setMarks] = useKept<number[]>(`${keep}.marks`, []);
  const [path, setPath] = useKept<number[]>(`${keep}.path`, [from]);
  const [mode, setMode] = useState<'mark' | 'route'>('mark');
  const seen = (c: number) => mine.has(c) || marks.includes(c);
  const clean = !path.some(seen);
  const step = (a: number, b: number) => (b === a - size ? 0 : b === a + 1 && b % size ? 1 : b === a + size ? 2 : b === a - 1 && a % size ? 3 : -1);
  const answer = path.at(-1) === to && clean ? path.slice(1).map((c, i) => MOVES[step(path[i]!, c)]).join('') : '';
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const visit = (c: number, dragging: boolean) => {
    const known = path.indexOf(c);
    if (known >= 0) { if (known < path.length - 1) setPath(path.slice(0, known + 1)); else if (!dragging && path.length > 1) setPath(path.slice(0, -1)); return; }
    if (seen(c) || step(path.at(-1)!, c) < 0) return;
    feedback('tap');
    setPath([...path, c]);
  };
  const press = (c: number) => {
    if (mode === 'route') { visit(c, false); return; }
    if (mine.has(c) || c === from || c === to) return;
    feedback('tap');
    setMarks(marks.includes(c) ? marks.filter((m) => m !== c) : [...marks, c]);
  };
  const drag = (e: ReactPointerEvent) => {
    if (mode !== 'route' || !e.buttons) return;
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-cell]')?.getAttribute('data-cell');
    if (cell && Number(cell) !== path.at(-1)) visit(Number(cell), true);
  };
  const S = 100;
  const centre = (c: number) => `${(c % size + 0.5) * S},${(Math.floor(c / size) + 0.5) * S}`;
  return (
    <>
      <div className="switch" role="group" aria-label="What a tap does">
        <button type="button" aria-pressed={mode === 'mark'} onClick={() => setMode('mark')}>Mark cameras</button>
        <button type="button" aria-pressed={mode === 'route'} onClick={() => setMode('route')}>Draw the way</button>
      </div>
      <svg viewBox={`-30 -36 ${size * S + 36} ${size * S + 42}`} className="board-svg" role="group" aria-label="Vault floor" onPointerMove={drag}>
        <Labels size={size} step={S} />
        {range(size ** 2).map((c) => {
          const role = mine.get(c);
          const watched = seen(c);
          return (
            <g key={c} data-cell={c} className={`floor-cell ${watched ? 'watched' : ''} ${role ? `role-${role}` : ''} ${path.includes(c) ? 'on-path' : ''}`} transform={`translate(${(c % size) * S} ${Math.floor(c / size) * S})`} {...tap(() => press(c))} aria-label={`${cellName(c, size)}${watched ? ', watched' : ''}${path.includes(c) ? ', on your way' : ''}`}>
              <rect x="3" y="3" width="94" height="94" rx="8" />
              {watched && <path className="lens" d="M50 28c-20 0-32 14-37 22 5 8 17 22 37 22s32-14 37-22c-5-8-17-22-37-22Zm0 10a12 12 0 1 1 0 24 12 12 0 0 1 0-24Z" />}
              {c === from && <path className="door" d="M30 84V20h40v64zM58 50h6v8h-6z" fillRule="evenodd" />}
              {c === to && <path className="vault" d="M50 14 84 34v34L50 88 16 68V34zM50 36a15 15 0 1 0 0 30 15 15 0 0 0 0-30Z" fillRule="evenodd" />}
            </g>
          );
        })}
        <polyline className={`way ${clean ? '' : 'spotted'}`} points={path.map(centre).join(' ')} pointerEvents="none" />
      </svg>
      <p className="how">{mode === 'mark' ? 'Tap every square a teammate reads out.' : !clean ? 'Your way crosses a camera. Tap an earlier square to go back.' : path.at(-1) === to ? 'You reached the vault.' : 'Slide or tap from the door to the vault.'}</p>
    </>
  );
}

/* ---------- The line-up ---------- */

function Lineup({ board, keep, onChange }: BoardProps<'lineup'>) {
  const { agents } = board;
  const [order, setOrder] = useKept<(string | null)[]>(keep, agents.map(() => null));
  const answer = order.includes(null) ? '' : order.map((n) => n![0]).join('');
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const [held, setHeld] = useState<string | null>(null);
  const put = (place: number) => {
    feedback('tap');
    const before = order[place]!;
    if (!held) { if (before) { setHeld(before); setOrder(order.map((n, i) => (i === place ? null : n))); } return; }
    const old = order.indexOf(held);
    setOrder(order.map((n, i) => (i === place ? held : i === old ? before : n)));
    setHeld(old < 0 && before ? before : null);
  };
  return (
    <>
      <ol className="row-of-agents">
        {order.map((n, i) => <li key={i}><button type="button" className={n ? 'filled' : ''} onClick={() => put(i)} aria-label={`Place ${i + 1}: ${n ?? 'empty'}`}>{n ? <Agent name={n} /> : <span className="spot" />}<small>{i + 1}</small></button></li>)}
      </ol>
      <div className="agent-pool" role="group" aria-label="Agents">
        {agents.map((n) => <button key={n} type="button" aria-pressed={held === n} disabled={order.includes(n)} onClick={() => { feedback('tap'); setHeld(held === n ? null : n); }}><Agent name={n} /></button>)}
      </div>
      <p className="how">{held ? `Now tap a place for ${held}.` : 'Tap an agent, then a place. Tap a placed agent to pick them up.'}</p>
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

/* ---------- Broken display ---------- */

const SEGMENTS = ['M22 8h56l-10 12H32z', 'M82 12v54L70 58V24z', 'M82 74v54l-12-12V82z', 'M22 132h56l-10-12H32z', 'M18 74v54l12-12V82z', 'M18 12v54l12-8V24z', 'M24 70l9-7h34l9 7-9 7H33z'];
const NAMES_AT = [[50, 18], [76, 45], [76, 104], [50, 130], [24, 104], [24, 45], [50, 75]] as const;

function Display({ board, parts, keep, onChange }: BoardProps<'display'>) {
  const [notes, setNotes] = useKept<number[]>(keep, []);
  const owner = new Map<number, Role>();
  const mine = parts.flatMap((p) => p.intel.map((s) => { owner.set(s, p.role); return s; }));
  const lit = (s: number) => (mine.filter((x) => x === s).length + Number(notes.includes(s))) % 2 === 1;
  const digits = range(board.digits).map((d) => readDigit(new Set(range(7).filter((s) => lit(d * 7 + s)))));
  const answer = digits.includes(null) ? '' : digits.join('');
  useEffect(() => { onChange(answer); }, [answer, onChange]);
  const flip = (s: number) => { feedback('tap'); setNotes(notes.includes(s) ? notes.filter((x) => x !== s) : [...notes, s]); };
  return (
    <>
      <div className="tubes" style={{ '--n': board.digits > 4 ? 3 : 2 } as CSSProperties}>
        {range(board.digits).map((d) => (
          <figure key={d} className={digits[d] === null ? '' : 'reads'}>
            <svg viewBox="0 0 100 140" role="group" aria-label={`Digit ${d + 1}`}>
              {SEGMENTS.map((path, s) => {
                const id = d * 7 + s;
                return (
                  <g key={s} className={`segment ${lit(id) ? 'lit' : ''} ${owner.has(id) ? `own role-${owner.get(id)}` : ''}`} {...tap(() => flip(id))} aria-label={`${d + 1}${'ABCDEFG'[s]}, ${lit(id) ? 'on' : 'off'}${owner.has(id) ? ', yours' : ''}`}>
                    <path className="touch" d={path} /><path d={path} /><text x={NAMES_AT[s]![0]} y={NAMES_AT[s]![1]} textAnchor="middle">{'ABCDEFG'[s]}</text>
                  </g>
                );
              })}
            </svg>
            <figcaption>{d + 1}</figcaption>
          </figure>
        ))}
      </div>
      <p className="how">Yours are in colour. Tap the ones your teammates see: a tap turns a segment on or off.</p>
      <p className="readout">{digits.map((d, i) => <span key={i}>{d ?? '?'}</span>)}</p>
    </>
  );
}
