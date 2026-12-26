import { useState } from 'react';
import type { FormEvent } from 'react';
import { LEVELS, MISSION_INFO, ROLE_INFO, WORLD_EVENT_INFO } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { MissionView, PlayerView, PuzzleView } from '../../shared/protocol.ts';
import { formatTime, useMatchNow } from '../lib/clock.ts';
import { feedback } from '../lib/feedback.ts';
import { Button, Countdown } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { MissionArt } from '../ui/mission-art.tsx';
import { ChallengeBoard } from './boards.tsx';
import { PassCard } from './hunt.tsx';
import { Specials } from './specials.tsx';
import { send } from './store.ts';

/** One answer box for every kind of puzzle. */
export function AnswerForm({ lockedUntil, onAnswer, numeric }: { lockedUntil: number; onAnswer: (answer: string) => Promise<{ correct?: boolean; note: string } | null>; numeric?: boolean }) {
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState('');
  const locked = lockedUntil > useMatchNow();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!answer.trim()) return;
    const r = await onAnswer(answer);
    if (!r) return;
    feedback(r.correct ? 'good' : 'miss');
    setResult(r.correct ? '' : r.note);
    setAnswer('');
  };
  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      <div className="row">
        <input value={answer} onChange={(e) => setAnswer(e.target.value)} aria-label="Answer" placeholder="Answer" inputMode={numeric ? 'numeric' : 'text'} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={60} />
        <Button type="submit" kind="main" disabled={locked}>{locked ? <Countdown to={lockedUntil} /> : 'Submit'}</Button>
      </div>
      {result && locked && <p className="small bad" role="status">{result}</p>}
    </form>
  );
}

export function Clues({ parts, me }: { parts: PuzzleView['parts']; me: Role }) {
  if (parts.length === 0) return null;
  return (
    <ul className="clues">
      {parts.map((p) => (
        <li key={p.role} className={`role-${p.role}`}>
          <span className="role-mark"><Icon name={p.role} size={24} /></span>
          <span><span className="small soft">{p.role === me ? 'Only you can see this' : `${ROLE_INFO[p.role].name} is away, so you all have this`}</span><strong>{p.text}</strong></span>
        </li>
      ))}
    </ul>
  );
}

export function Missions({ view, onScan, onMap }: { view: PlayerView; onScan: () => void; onMap: () => void }) {
  const { missions, me, events, drops, core, match, series } = view;
  const broadcast = events.find((e) => e.broadcast);
  if (match.status === 'deploy') {
    return <Empty title="Get to your spawn station" text="Missions open when the operation goes live. The map shows where your squad starts." />;
  }
  return (
    <div className="stack loose">
      <PassCard view={view} />
      {core && <Core core={core} view={view} onScan={onScan} />}
      <Specials view={view} onScan={onScan} />
      {broadcast?.broadcast && !broadcast.broadcast.solved && (
        <section className="mission event">
          <header><h3>{WORLD_EVENT_INFO.broadcast.name}</h3><strong className="reward">+{match.config.points.broadcast}</strong></header>
          <p className="small">For every squad, from anywhere. Ends in <Countdown to={broadcast.until} />.</p>
          <p className="prompt">{broadcast.broadcast.prompt}</p>
          <RoleHelp view={view} hintsLeft={0} lockedUntil={broadcast.broadcast.lockedUntil} />
          <AnswerForm lockedUntil={broadcast.broadcast.lockedUntil} onAnswer={(answer) => send({ type: 'broadcast', answer })} />
        </section>
      )}
      {drops.filter((d) => !d.claimed && d.stationId === me.presence?.stationId).map((d) => (
        <section key={d.id} className="mission event">
          <header><h3>Supply drop is here</h3><strong className="reward">+{match.config.points.supply}</strong></header>
          <Button kind="main" onClick={() => send({ type: 'drop.claim', dropId: d.id })}>Collect it</Button>
        </section>
      ))}
      {/* A running challenge fills the screen, so it goes first. */}
      {missions.toSorted((a, b) => Number(b.status === 'active') - Number(a.status === 'active')).map((m) => <Mission key={m.id} m={m} view={view} onMap={onMap} />)}
      {series && <Series series={series} />}
      {!core && missions.length === 0 && !broadcast && match.status !== 'finale' && (
        me.presence ? <Empty title={series ? 'All solved here' : 'Nothing left here'} text={match.config.hunt ? 'This QR code has nothing more for your squad. Go and find another one.' : 'This station has no missions for your squad. Pick another one on the map.'} />
          : <Empty title="No missions yet" text={match.config.hunt ? 'QR codes are hidden around the site. Find one, scan it and solve what it holds. The Stalker can get clues.' : 'Missions belong to stations. Walk to one and scan its QR code.'} action={<Button onClick={onScan}><Icon name="scan" />Scan a station</Button>} />
      )}
    </div>
  );
}

function Empty({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty-state"><h3>{title}</h3><p className="soft">{text}</p>{action}</div>;
}

/** How far the squad is with the challenges at this station. */
function Series({ series }: { series: NonNullable<PlayerView['series']> }) {
  if (series.total < 2) return null;
  return <p className="series" aria-label={`${series.done} of ${series.total} challenges solved here`}>{Array.from({ length: series.total }, (_, i) => <i key={i} className={i < series.done ? 'on' : i === series.done ? 'now' : ''} />)}<span>{series.done} of {series.total} solved here</span></p>;
}

function Mission({ m, view, onMap }: { m: MissionView; view: PlayerView; onMap: () => void }) {
  const { me, squad, match } = view;
  const now = useMatchNow();
  const here = squad.members.filter((x) => x.hp > 0 && me.presence && x.station === me.presence.label).length;
  const doubled = view.events.some((e) => e.kind === 'double_points');
  const waiting = m.retryAt !== null && m.retryAt > now;
  return (
    <section className={`mission ${m.status}`}>
      <header>
        <span className="kind"><MissionArt type={m.type} /></span>
        <div className="grow"><h3>{m.title}</h3><p className="small soft">{m.total > 1 && `Challenge ${m.nth} of ${m.total}. `}{MISSION_INFO[m.type].name}</p></div>
        <strong className="reward">{m.status === 'done' ? <Icon name="check" label="Complete" /> : `+${m.points * (doubled ? 2 : 1)}`}</strong>
      </header>
      {m.brief && m.status !== 'done' && <p>{m.brief}</p>}

      {(m.status === 'available' || m.status === 'failed') && (
        <>
          <p>{MISSION_INFO[m.type].blurb}</p>
          {waiting && <div className="cooling"><p>Only this QR code is cooling down, and only for your squad. Wait here, or solve another one meanwhile.</p><Button onClick={onMap}>Try another QR</Button></div>}
          {!waiting && m.blocked && <p className="outlook risk">{m.blocked}</p>}
          <ul className="terms">
            {m.type !== 'relay' && m.type !== 'question' && <li><b>{LEVELS[m.difficulty - 1]}</b></li>}
            {m.minPresent > 1 && <li><Icon name="squad" />{here} here, {m.minPresent} needed</li>}
            {m.timeLimitSec > 0 && <li><Icon name="clock" />{formatTime(m.timeLimitSec * 1000)}</li>}
            {m.closesAt !== null && m.closesAt - now < CLOSING_SOON_MS && <li className="risk">Station closes in <Countdown to={m.closesAt} /></li>}
            {m.type !== 'relay' && m.type !== 'question' && match.config.failDamage > 0 && <li className="risk"><Icon name="medic" />−{match.config.failDamage} HP if you fail</li>}
          </ul>
          {m.timeLimitSec > 0 && !waiting && !m.blocked && <p className="small soft">Take your time to read this. The clock starts for the whole squad when one of you presses the button.{match.config.challengeCooldownSec > 0 && m.id !== 'side' && ` After it, solved or not, this QR code rests for ${formatTime(match.config.challengeCooldownSec * 1000)}.`}</p>}
          <Button kind="main" disabled={here < m.minPresent || waiting || m.blocked !== null} onClick={() => send({ type: 'mission.start', missionId: m.id })}>
            {waiting ? <>Cooldown <Countdown to={m.retryAt!} /></> : here < m.minPresent ? `Waiting for ${m.minPresent - here} more` : m.blocked ? 'Cannot start now' : 'Start challenge'}
          </Button>
        </>
      )}

      {m.status === 'active' && (m.type === 'relay' ? (
        <ol className="route">{m.route.map((r, i) => <li key={r.label} className={r.done ? 'done' : m.route.findIndex((x) => !x.done) === i ? 'next' : ''}>{r.label}</li>)}</ol>
      ) : (
        <>
          {match.config.watermark && <Watermark text={`${squad.name} · ${squad.number}`} />}
          {m.deadline !== null && <Fuse deadline={m.deadline} total={m.timeLimitSec * 1000} />}
          <Play puzzle={m} keep={`${m.id}.${m.deadline}`} view={view} missionId={m.id} onAnswer={(answer) => send({ type: 'mission.submit', missionId: m.id, answer })} />
        </>
      ))}
    </section>
  );
}

const CLOSING_SOON_MS = 10 * 60_000;

/** The squad's name behind the puzzle. It cannot be read aloud or tapped, and it never covers what has to be read. */
function Watermark({ text }: { text: string }) {
  return <div className="watermark" aria-hidden="true">{Array.from({ length: 24 }, (_, i) => <span key={i}>{text}</span>)}</div>;
}

/** The time left, as a fuse that burns down. */
function Fuse({ deadline, total }: { deadline: number; total: number }) {
  const left = Math.max(0, deadline - useMatchNow());
  return <div className={`fuse ${left < total / 5 ? 'short' : ''}`}><span><i style={{ transform: `scaleX(${left / total})` }} /></span><strong className="deadline"><Countdown to={deadline} /></strong></div>;
}

/** A running puzzle: what everyone is told, what only this player is told, and the board to play on. */
function Play({ puzzle, keep, view, missionId, numeric, onAnswer }: {
  puzzle: PuzzleView & Pick<MissionView, 'hint' | 'hintsLeft' | 'lockedUntil' | 'submitRole' | 'canSubmit'> & { tries?: MissionView['tries'] };
  keep: string; view: PlayerView; missionId?: string; numeric?: boolean; onAnswer: (answer: string) => Promise<{ correct?: boolean; note: string } | null>;
}) {
  const { me, match } = view;
  const { submitRole } = puzzle;
  const blocked = submitRole && submitRole !== me.role && !view.squad.absent.includes(submitRole) ? `Tell ${ROLE_INFO[submitRole].name}. They enter the answer.` : 'Check in here to answer.';
  return (
    <>
      <p className="prompt">{puzzle.shared}</p>
      <Clues parts={puzzle.parts} me={me.role} />
      {puzzle.hint && <p className="hint-line"><Icon name="gunner" size={18} />{puzzle.hint}</p>}
      {puzzle.board
        ? <ChallengeBoard board={puzzle.board} parts={puzzle.parts} tries={puzzle.tries ?? []} keep={keep} locked={puzzle.lockedUntil} canSubmit={puzzle.canSubmit} blocked={blocked} onAnswer={onAnswer} />
        : puzzle.canSubmit ? <AnswerForm lockedUntil={puzzle.lockedUntil} numeric={numeric} onAnswer={onAnswer} /> : <p className="tell">{blocked}</p>}
      <RoleHelp view={view} missionId={missionId} hintsLeft={puzzle.hintsLeft} lockedUntil={puzzle.lockedUntil} />
      {puzzle.board?.kind !== 'breaker' && match.config.wrongDamage > 0 && <p className="stakes">A wrong answer costs you {match.config.wrongDamage} HP.{missionId && match.config.failDamage > 0 && ` Running out of time costs everyone ${match.config.failDamage}.`}</p>}
      {puzzle.board?.kind === 'breaker' && match.config.failDamage > 0 && <p className="stakes">If the lock jams or time runs out, everyone loses {match.config.failDamage} HP.</p>}
    </>
  );
}

/** What The Boss and The Hacker can do about the puzzle in front of them. */
function RoleHelp({ view, missionId, hintsLeft, lockedUntil }: { view: PlayerView; missionId?: string; hintsLeft: number; lockedUntil: number }) {
  const { me, squad, match } = view;
  const now = useMatchNow();
  const cost = match.config.points.hint;
  const buys = view.progress !== null && hintsLeft > 0;
  const overrides = me.role === 'decoder' && lockedUntil > now;
  if (!buys && !overrides) return null;
  return (
    <div className="row wrap">
      {buys && <Button className="role-button role-gunner" disabled={squad.score < cost} onClick={() => send({ type: 'hint', missionId })}><Icon name="gunner" />Buy a hint, {cost} points</Button>}
      {overrides && <Button className="role-button role-decoder" disabled={me.skillAt > now} onClick={() => send({ type: 'override' })}><Icon name="lock" />{me.skillAt > now ? <Countdown to={me.skillAt} /> : 'Override the lock'}</Button>}
    </div>
  );
}

function Core({ core, view, onScan }: { core: NonNullable<PlayerView['core']>; view: PlayerView; onScan: () => void }) {
  const { me, squad } = view;
  const now = useMatchNow();
  const steps = ['breach', 'sync', 'decode'] as const;
  const names = { breach: 'Breach', sync: 'Synchronise', decode: 'Decode' };
  const at = core.stage === 'captured' ? 3 : steps.indexOf(core.stage);
  const linked = core.syncUntil !== null && core.syncUntil > now ? core.synced : [];
  if (core.stage === 'captured') {
    return <section className="mission core"><h2>Core captured</h2><p>{squad.name} took place {core.place} and earned {core.award} points. Hold your ground until the end.</p></section>;
  }
  return (
    <section className="mission core">
      <header><h2>Shadow Core</h2></header>
      <ol className="steps">{steps.map((s, i) => <li key={s} className={i < at ? 'done' : i === at ? 'now' : ''}>{names[s]}</li>)}</ol>
      {!core.here ? (
        <><p>Check in at {squad.corePoint ?? core.stationLabels.join(' or ')}{squad.corePoint && ', your squad’s own point'}. {core.needed > 1 && `${core.needed} of you must be there.`} Walk. Every squad has the same time.</p><Button kind="main" onClick={onScan}><Icon name="scan" />Scan the Core</Button></>
      ) : core.stage === 'sync' ? (
        <>
          <p>{core.needed === 1 ? 'Press to synchronise.' : `${core.needed} of you must press this within ${view.match.config.syncWindowSec} seconds of each other.`}</p>
          <Button kind="main" className="sync" onClick={() => send({ type: 'core.sync' })}>{linked.includes(me.id) ? 'Linked' : 'Link now'}</Button>
          <p className="small" role="status">{linked.length} of {core.needed} linked{core.syncUntil !== null && linked.length > 0 && <>. <Countdown to={core.syncUntil} /> left</>}</p>
        </>
      ) : (
        <>
          {core.present < core.needed && <p className="alert-line">{core.needed - core.present} more of you must check in here.</p>}
          <Play puzzle={core} keep={`core.${view.match.id}.${core.stage}`} view={view} onAnswer={(answer) => send({ type: 'core.submit', answer })} />
        </>
      )}
    </section>
  );
}
