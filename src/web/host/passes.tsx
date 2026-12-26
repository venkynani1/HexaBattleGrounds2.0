import { useState } from 'react';
import type { HostView } from '../../shared/protocol.ts';
import { Button, Countdown } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { Scanner } from '../ui/scanner.tsx';
import { ConfirmButton } from './confirm.tsx';
import { command } from './store.ts';

const STATE = { none: '', earned: 'Pass earned, not scanned', scanned: 'In the final' };

/** Who may play the final challenge, and the moment it starts. */
export function Passes({ view }: { view: HostView }) {
  const { match, squads, clock } = view;
  const [scanning, setScanning] = useState(false);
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
            <span className="grow"><strong>{s.name}</strong> <span className="small soft">{STATE[s.pass] || `${s.solved} of ${match.config.passQrs} QR codes`}</span></span>
            {open && s.pass === 'none' && (
              <ConfirmButton kind="quiet" label="Give pass" title={`Give ${s.name} a pass?`} confirm="Give pass" onConfirm={() => command({ type: 'givePass', squadId: s.id, reason: 'The Game Master decided' })}><p>They have solved {s.solved} of {match.config.passQrs} QR codes. Every squad will hear that they earned a pass.</p></ConfirmButton>
            )}
          </li>
        ))}
      </ul>
      {scanning && (
        <Scanner title="Scan a pass" hint="Point at the pass on the squad’s phone." manualLabel="Code under the pass" onClose={() => setScanning(false)}
          onCode={async (code) => { const ok = await command({ type: 'scanPass', code }); if (ok) setScanning(false); return ok; }} />
      )}
    </section>
  );
}
