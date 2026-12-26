import { useState } from 'react';
import type { HostView } from '../../shared/protocol.ts';
import { Button, Countdown, Sheet } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { Scanner } from '../ui/scanner.tsx';
import { ConfirmButton } from './confirm.tsx';
import { command } from './store.ts';

const STATE = { none: '', earned: 'Pass earned, not scanned', scanned: 'In the final' };
const SOURCE = { earned: '', catchup: ', with catch-ups', host: ', given by you' };

/** Who may play the final challenge, and the moment it starts. */
export function Passes({ view }: { view: HostView }) {
  const { match, squads, clock } = view;
  const [scanning, setScanning] = useState(false);
  const [giving, setGiving] = useState<string | null>(null);
  const lucky = squads.find((s) => s.id === giving);
  if (!match.config.hunt || (match.status !== 'live' && match.status !== 'finale')) return null;
  const open = !match.challengeAt;
  const inside = squads.filter((s) => s.pass === 'scanned').length;
  const waiting = squads.filter((s) => s.pass === 'earned').length;
  const rank = { scanned: 0, earned: 1, none: 2 };
  const rows = [...squads].sort((a, b) => rank[a.pass] - rank[b.pass] || b.solved - a.solved || a.number - b.number);
  return (
    <section className="stack passes">
      <h3>Passes to the final</h3>
      {match.challengeAt ? <p>The final challenge is running for {inside} {inside === 1 ? 'squad' : 'squads'}.</p> : (
        <>
          <p>{inside} in, {waiting} with a pass still to scan.{match.challengeDue !== null && <> The final starts by itself in <strong><Countdown to={match.challengeDue} /></strong>.</>}</p>
          <div className="row wrap">
            <Button kind="main" disabled={clock.paused} onClick={() => setScanning(true)}><Icon name="scan" />Scan a pass</Button>
            {match.status === 'finale' && (
              <ConfirmButton label="Start the final now" title="Start the final challenge?" confirm="Start for everyone" disabled={clock.paused || inside === 0} onConfirm={() => command({ type: 'startChallenge' })}>
                <p>It starts at the same moment for all {inside} squads.{waiting > 0 && ` ${waiting} more earned a pass that you have not scanned. They will miss it.`}</p>
              </ConfirmButton>
            )}
          </div>
        </>
      )}
      <ul className="pass-list">
        {rows.map((s) => (
          <li key={s.id} className={s.pass}>
            <span className="grow"><strong>{s.name}</strong> <span className="small soft">{STATE[s.pass] ? `${STATE[s.pass]}${s.passSource ? SOURCE[s.passSource] : ''}` : `${s.outlook.solved + s.outlook.credits} of ${match.config.passQrs}${s.outlook.credits ? `, ${s.outlook.credits} with catch-ups` : ''}`}</span></span>
            {open && s.pass === 'none' && (
              <Button kind="quiet" onClick={() => setGiving(s.id)}>Give pass</Button>
            )}
          </li>
        ))}
      </ul>
      {lucky && <GivePass squad={lucky} needed={match.config.passQrs} onClose={() => setGiving(null)} />}
      {scanning && (
        <Scanner title="Scan a pass" hint="Point at the pass on the squad’s phone." manualLabel="Code under the pass" onClose={() => setScanning(false)}
          onCode={async (code) => { const ok = await command({ type: 'scanPass', code }); if (ok) setScanning(false); return ok; }} />
      )}
    </section>
  );
}

/** A pass that was not earned. It is always given by hand, with a reason, and counted apart from the earned ones. */
export function GivePass({ squad, needed, onClose }: { squad: HostView['squads'][number]; needed: number; onClose: () => void }) {
  const [reason, setReason] = useState('');
  return (
    <Sheet title={`Give ${squad.name} a pass?`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void command({ type: 'givePass', squadId: squad.id, reason }).then((ok) => { if (ok) onClose(); }); }}>
        <p>They have {squad.outlook.solved + squad.outlook.credits} of {needed}. The log and the results show that you gave this pass, and why.</p>
        <div className="field"><label htmlFor="pass-reason">Reason</label><input id="pass-reason" value={reason} minLength={3} maxLength={120} required onChange={(e) => setReason(e.target.value)} placeholder="Their station closed by mistake" /></div>
        <Button type="submit" kind="main">Give the pass</Button>
      </form>
    </Sheet>
  );
}
