import type { CampusView, PlayerView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { Button, Countdown, Meter, Qr } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { ageText } from '../ui/people.tsx';
import { MarkButton } from './desk.tsx';
import { turnOnLocation } from './location.ts';
import { useStore } from './store.ts';

/** The one screen that asks for location, and says exactly what happens to it. */
export function LocationGate({ view }: { view: PlayerView }) {
  const { match, me } = view;
  if (!match.config.hunt || me.sharing) return null;
  return (
    <section className="location-gate">
      <h3>{me.mustShare ? 'Turn on location to play' : 'Share your location?'}</h3>
      <p>During the match, every player and the Game Master see you on the map: outdoors from your phone, indoors from your last scan.</p>
      <p className="small">It starts and stops with the match. Only your latest spot is kept, and it is wiped at the end.</p>
      <Button kind="main" onClick={turnOnLocation}>Turn on location</Button>
      <p className="small soft">{me.mustShare ? 'Rather not? Ask the Game Master, who can let you play without it.' : 'You can play without it.'}</p>
    </section>
  );
}

export function PassCard({ view }: { view: PlayerView }) {
  const { pass } = view.squad;
  const { match } = view;
  if (!pass || match.status === 'deploy' || match.challengeAt) return null;
  if (pass.scanned) return <section className="pass-card in"><Icon name="check" size={30} /><div><h3>You are in the final challenge</h3><p className="small">{match.challengeDue === null ? 'Be at the Shadow Core when the zone closes.' : <>It starts for everyone in <Countdown to={match.challengeDue} />, or sooner. Check in at the Core now.</>}</p></div></section>;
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
  if (match.status === 'finale') return <section className="pass-card"><div><h3>No pass this time</h3><p>Your squad solved {pass.solved} of {pass.needed} QR codes. Your points still count. Stay where you are, or watch the final at the Shadow Core.</p></div></section>;
  return (
    <section className="pass-card">
      <div className="grow stack tight">
        <span className="row apart"><strong>Pass to the final</strong><span className="tabular">{pass.solved} of {pass.needed} QR codes solved</span></span>
        <Meter value={pass.solved} max={pass.needed} label="QR codes solved" />
        <span className="small soft">Solve one mission at a QR code and it counts.{view.squad.unfound > 0 && ` ${view.squad.unfound} open QR codes are still hidden from you.`}</span>
      </div>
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
export function RivalList({ view, campus }: { view: PlayerView; campus: CampusView }) {
  const people = useStore((s) => s.people);
  const now = useMatchNow();
  const rivals = Object.values(people).filter((p) => p.squadId !== view.squad.id);
  if (rivals.length === 0) return null;
  const floors = new Map(campus.buildings.flatMap((b) => b.floors.map((f) => [f.id, `${b.name}, ${f.name}`] as const)));
  const seen = rivals.filter((p) => p.place).sort((a, b) => b.place!.at - a.place!.at);
  return (
    <details className="rivals">
      <summary>Rivals on the map: {seen.length} of {rivals.length}</summary>
      <ul>{seen.map((p) => <li key={p.id} className="row apart"><span><strong>{p.name}</strong> <span className="small soft">squad {p.squad}{p.down && ', knocked out'}</span></span><span className="small soft">{floors.get(p.place!.floorId)}, {ageText(now - p.place!.at)}</span></li>)}</ul>
      <p className="small soft">Indoors, the map shows the area of a rival’s last scan, not the exact spot.</p>
    </details>
  );
}
