import { useState } from 'react';
import type { FormEvent } from 'react';
import { MISSION_INFO, MISSION_STYLE, ROLE_INFO, WORLD_EVENT_INFO } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { MissionView, PlayerView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { feedback } from '../lib/feedback.ts';
import { Button, Countdown } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { PassCard } from './hunt.tsx';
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

export function Clues({ parts, me }: { parts: { role: Role; text: string }[]; me: Role }) {
  return (
    <ul className="clues">
      {parts.map((p) => (
        <li key={p.role} className={`role-${p.role}`}>
          <span className="role-mark"><Icon name={p.role} /></span>
          <span><span className="small soft">{p.role === me ? 'Only you can see this' : `${ROLE_INFO[p.role].name} is away, so you all have this`}</span><strong>{p.text}</strong></span>
        </li>
      ))}
    </ul>
  );
}

export function Missions({ view, onScan }: { view: PlayerView; onScan: () => void }) {
  const { missions, me, events, drops, core, match } = view;
  const broadcast = events.find((e) => e.broadcast);
  if (match.status === 'deploy') {
    return <Empty title="Get to your spawn station" text="Missions open when the operation goes live. The map shows where your squad starts." />;
  }
  return (
    <div className="stack loose">
      <PassCard view={view} />
      {core && <Core core={core} view={view} onScan={onScan} />}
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
      {missions.map((m) => <Mission key={m.id} m={m} view={view} />)}
      {!core && missions.length === 0 && !broadcast && match.status !== 'finale' && (
        me.presence ? <Empty title="Nothing left here" text={match.config.hunt ? 'This QR code has nothing more for your squad. Go and find another one.' : 'This station has no missions for your squad. Pick another one on the map.'} />
          : <Empty title="No missions yet" text={match.config.hunt ? 'QR codes are hidden around the site. Find one, scan it and solve what it holds. The Stalker can get clues.' : 'Missions belong to stations. Walk to one and scan its QR code.'} action={<Button onClick={onScan}><Icon name="scan" />Scan a station</Button>} />
      )}
    </div>
  );
}

function Empty({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty-state"><h3>{title}</h3><p className="soft">{text}</p>{action}</div>;
}

function Mission({ m, view }: { m: MissionView; view: PlayerView }) {
  const { me, squad } = view;
  const now = useMatchNow();
  const here = squad.members.filter((x) => x.hp > 0 && me.presence && x.station === me.presence.label).length;
  const doubled = view.events.some((e) => e.kind === 'double_points');
  const waiting = m.retryAt !== null && m.retryAt > now;
  return (
    <section className={`mission ${m.status}`}>
      <header>
        <div><h3>{m.title}</h3><p className="small soft">{MISSION_INFO[m.type].name}. {MISSION_STYLE[MISSION_INFO[m.type].style]}</p></div>
        <strong className="reward">{m.status === 'done' ? <Icon name="check" label="Complete" /> : `+${m.points * (doubled ? 2 : 1)}`}</strong>
      </header>
      {m.brief && m.status !== 'done' && <p>{m.brief}</p>}

      {(m.status === 'available' || m.status === 'failed') && (
        <>
          <p className="small soft">
            {MISSION_INFO[m.type].blurb}
            {m.minPresent > 1 && ` Needs ${m.minPresent} of you checked in here. ${here} so far.`}
            {m.timeLimitSec > 0 && ` You get ${m.timeLimitSec} seconds.`}
          </p>
          <Button kind="main" disabled={here < m.minPresent || waiting} onClick={() => send({ type: 'mission.start', missionId: m.id })}>
            {waiting ? <>Try again in <Countdown to={m.retryAt!} /></> : here < m.minPresent ? `Waiting for ${m.minPresent - here} more` : 'Start mission'}
          </Button>
        </>
      )}

      {m.status === 'active' && (
        <>
          {m.deadline !== null && <p className="deadline"><Countdown to={m.deadline} /> left</p>}
          {m.type === 'relay' ? (
            <ol className="route">{m.route.map((r, i) => <li key={r.label} className={r.done ? 'done' : m.route.findIndex((x) => !x.done) === i ? 'next' : ''}>{r.label}</li>)}</ol>
          ) : (
            <>
              <p className="prompt">{m.shared}</p>
              <Clues parts={m.parts} me={me.role} />
              {m.hint && <p className="hint-line">{m.hint}</p>}
              <RoleHelp view={view} missionId={m.id} hintsLeft={m.hintsLeft} lockedUntil={m.lockedUntil} />
              {m.parts.some((p) => p.text.includes('Shift')) && <ShiftTable />}
              {m.type === 'roles' && <p className="small soft">Finished: {m.solvedRoles.length ? m.solvedRoles.map((r) => ROLE_INFO[r].name).join(', ') : 'nobody yet'}</p>}
              {m.canSubmit ? <AnswerForm lockedUntil={m.lockedUntil} onAnswer={(answer) => send({ type: 'mission.submit', missionId: m.id, answer })} />
                : <p className="small soft">{m.submitRole && m.submitRole !== me.role ? `Tell ${ROLE_INFO[m.submitRole].name}. They enter the answer.` : m.solvedRoles.includes(me.role) ? 'Your task is done. Help the others.' : 'Check in at this mission’s station to answer.'}</p>}
            </>
          )}
        </>
      )}
    </section>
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

/** Lines up two alphabets, like a paper cipher wheel. It does the looking up, not the thinking. */
function ShiftTable() {
  const [by, setBy] = useState(1);
  const letters = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
  return (
    <details className="shift">
      <summary>Cipher table</summary>
      <label htmlFor="shift">Shift back by <strong className="tabular">{by}</strong></label>
      <input id="shift" type="range" min="1" max="25" value={by} onChange={(e) => setBy(Number(e.target.value))} />
      <div className="shift-grid">{letters.map((l, i) => <span key={l}><b>{l}</b><i>{letters[(i - by + 26) % 26]}</i></span>)}</div>
      <p className="small soft">Top: the letter you were given. Bottom: the real letter.</p>
    </details>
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
        <><p>Check in at {core.stationLabels.join(' or ')}. {core.needed > 1 && `${core.needed} of you must be there.`} Walk. Every squad has the same time.</p><Button kind="main" onClick={onScan}><Icon name="scan" />Scan the Core</Button></>
      ) : core.stage === 'sync' ? (
        <>
          <p>{core.needed === 1 ? 'Press to synchronise.' : `${core.needed} of you must press this within ${view.match.config.syncWindowSec} seconds of each other.`}</p>
          <Button kind="main" className="sync" onClick={() => send({ type: 'core.sync' })}>{linked.includes(me.id) ? 'Linked' : 'Link now'}</Button>
          <p className="small" role="status">{linked.length} of {core.needed} linked{core.syncUntil !== null && linked.length > 0 && <>. <Countdown to={core.syncUntil} /> left</>}</p>
        </>
      ) : (
        <>
          <p className="prompt">{core.shared}</p>
          <Clues parts={core.parts} me={me.role} />
          {core.stage === 'decode' && <ShiftTable />}
          {core.hint && <p className="hint-line">{core.hint}</p>}
          <RoleHelp view={view} hintsLeft={core.hintsLeft} lockedUntil={core.lockedUntil} />
          {core.present < core.needed && <p className="small warn">{core.needed - core.present} more of you must check in here.</p>}
          {!core.canSubmit && core.submitRole
            ? <p className="small soft">Tell {ROLE_INFO[core.submitRole].name}. They enter the answer.</p>
            : <AnswerForm lockedUntil={core.lockedUntil} numeric={core.stage === 'breach'} onAnswer={(answer) => send({ type: 'core.submit', answer })} />}
        </>
      )}
    </section>
  );
}
