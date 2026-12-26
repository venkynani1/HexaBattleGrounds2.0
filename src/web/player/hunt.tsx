import type { PlayerView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { Button, Countdown, Meter, Qr } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { ageText } from '../ui/people.tsx';
import { MarkButton } from './desk.tsx';
import { turnOnLocation } from './location.ts';
import { send, useStore } from './store.ts';

/** The one screen that asks for location. It says who sees what, and for how long, before the phone's own question comes up. */
export function LocationGate({ view }: { view: PlayerView }) {
  const { match, me } = view;
  const { gpsKeepSec, rivalGridM } = match.config;
  if (!match.config.hunt || me.sharing) return null;
  return (
    <section className="location-gate">
      <h3>{me.mustShare ? 'Turn on location to play' : 'Share your location?'}</h3>
      <dl className="facts">
        <div><dt>Who sees it</dt><dd>Everyone in this match, on the map. Your squad and the Game Master see the exact spot. {rivalGridM > 0 ? `Rivals see it rounded to ${rivalGridM} metres.` : 'Rivals do too.'}</dd></div>
        <div><dt>When</dt><dd>Only from the start of deployment to the end of the match, while this page is open.</dd></div>
        <div><dt>How long it is kept</dt><dd>Only the latest spot, for {gpsKeepSec < 120 ? `${gpsKeepSec} seconds` : `${Math.round(gpsKeepSec / 60)} minutes`} at most. No trail and no history. It is deleted at once if you turn this off, and when the match ends.</dd></div>
      </dl>
      <Button kind="main" onClick={turnOnLocation}>Turn on location</Button>
      <p className="small">Your phone asks you next. You can say no{me.mustShare ? ' and ask the Game Master to let you play with QR codes only' : ' and play with QR codes only'}. Then others see just the number of the last QR code you scanned.</p>
    </section>
  );
}

export function PassCard({ view }: { view: PlayerView }) {
  const { pass } = view.squad;
  const { match } = view;
  if (!pass || match.status === 'deploy' || match.challengeAt) return null;
  const core = view.squad.corePoint;
  if (pass.scanned) return <section className="pass-card in"><Icon name="check" size={30} /><div><h3>You are in the final challenge</h3><p className="small">{match.challengeDue === null ? 'Be at the Shadow Core when the zone closes.' : <>It starts for everyone in <Countdown to={match.challengeDue} />, or sooner. Check in{core ? ` at ${core}` : ' at the Core'} now.</>}</p></div></section>;
  if (pass.code) {
    return (
      <section className="pass-card earned">
        <div className="pass-qr"><Qr text={`OSP1:${pass.code}`} label="Your squad’s pass" /></div>
        <div className="stack">
          <h3>Your pass to the final</h3>
          <p>Walk to the Shadow Core and show this to the Game Master. One phone is enough for the squad.</p>
          <p className="small">Code <strong className="code-text">{pass.code}</strong>{match.challengeDue !== null && <>. The final starts in <Countdown to={match.challengeDue} /></>}</p>
        </div>
      </section>
    );
  }
  if (match.status === 'finale') return <><section className="pass-card"><div><h3>No pass this time</h3><p>Your squad has {pass.solved + pass.credits} of {pass.needed}. Your points still count. Stay where you are, or watch the final at the Shadow Core.</p></div></section><SideMission view={view} /></>;
  const have = pass.solved + pass.credits;
  return (
    <section className="pass-card">
      <div className="grow stack tight">
        <span className="row apart"><strong>Pass to the final</strong><span className="tabular">{have} of {pass.needed}</span></span>
        <Meter value={have} max={pass.needed} label="Progress to the pass" />
        <span className="small soft">{pass.solved} different QR codes solved{pass.credits > 0 && `, ${pass.credits} made up with catch-ups`}. One solved challenge counts a QR code. The rest there are extra points.{view.squad.unfound > 0 && ` ${view.squad.unfound} open QR codes are still hidden from you.`}</span>
        <PassOutlook view={view} />
      </div>
    </section>
  );
}

/** Says early, and in plain words, when the pass is getting out of reach, and what to do about it. */
function PassOutlook({ view }: { view: PlayerView }) {
  const { outlook, catchUp } = view.squad;
  const now = useMatchNow();
  if (!outlook) return null;
  return (
    <>
      {outlook.state === 'risk' && <p className="outlook risk"><strong>Time is getting short.</strong> You need {outlook.needed - outlook.solved - outlook.credits} more. At a normal pace there is time for about {outlook.likely}. Pick QR codes close to you and keep walking, not running.</p>}
      {outlook.state === 'impossible' && !catchUp && <p className="outlook risk">Too few QR codes are left for the pass. Keep playing for points, and ask the Game Master.</p>}
      {catchUp && !catchUp.running && (
        <div className="outlook catch-up">
          <p><strong>Catch-up challenges</strong> Too few QR codes are left for your pass. Each catch-up you solve makes up for one, {catchUp.left} at most. Do them at any open station.</p>
          <Button disabled={catchUp.readyAt > now || !view.me.presence} onClick={() => send({ type: 'catchup.start' })}>{catchUp.readyAt > now ? <>Next one in <Countdown to={catchUp.readyAt} /></> : view.me.presence ? 'Start a catch-up' : 'Check in at a station first'}</Button>
        </div>
      )}
    </>
  );
}

function SideMission({ view }: { view: PlayerView }) {
  const { side } = view.squad;
  const now = useMatchNow();
  if (!side || side.running) return null;
  return (
    <section className="mission event">
      <header><h3>Side mission</h3><strong className="reward">+{view.match.config.points.side}</strong></header>
      <p>Optional, and worth much less than the final. Solve it together from where you are.</p>
      <Button kind="main" disabled={side.readyAt > now} onClick={() => send({ type: 'side.start' })}>{side.readyAt > now ? <Countdown to={side.readyAt} /> : 'Start it'}</Button>
    </section>
  );
}

export function ClueList({ view }: { view: PlayerView }) {
  const { clues, marked } = view.squad;
  if (clues.length === 0) return null;
  return (
    <section className="clue-strip">
      <h3>Clues</h3>
      <ul className="targets">
        {clues.map((c) => (
          <li key={c.stationId}>
            <b className="qr-number">{c.number}</b>
            <span className="grow"><strong>{c.where}{marked === c.stationId && ' (target)'}</strong>{c.text && <span className="clue-text">{c.text}</span>}<span className="small soft">{c.missions.length ? c.missions.map((m) => `${m.title}, ${m.points} points`).join('. ') : 'No missions, but maybe supplies'}</span></span>
            <MarkButton view={view} stationId={c.stationId} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The same positions as the map, in words, freshest first. */
export function RivalList({ view }: { view: PlayerView }) {
  const people = useStore((s) => s.people);
  const now = useMatchNow();
  const rivals = Object.values(people).filter((p) => p.squadId !== view.squad.id);
  if (rivals.length === 0) return null;
  const seen = rivals.flatMap((p) => { const at = Math.max(p.spot?.at ?? 0, p.qr?.at ?? 0); return at ? [{ ...p, at }] : []; }).sort((a, b) => b.at - a.at);
  return (
    <details className="rivals">
      <summary>Rivals: {seen.length} of {rivals.length} seen</summary>
      <ul>{seen.map((p) => <li key={p.id} className="row apart"><span><strong>{p.name}</strong> <span className="small soft">squad {p.squad}{p.down && ', knocked out'}</span></span><span className="small soft">{p.qr && `last scan QR ${p.qr.number}, `}{ageText(now - p.at)}</span></li>)}</ul>
    </details>
  );
}
