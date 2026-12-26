import { useState } from 'react';
import { ROLES } from '../../shared/constants.ts';
import type { PlayerView } from '../../shared/protocol.ts';
import { Button, Qr, Sheet } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { squadNumber } from '../lib/names.ts';
import { EquipmentCheck } from './equipment.tsx';
import { LocationGate } from './hunt.tsx';
import { Formation } from './roles.tsx';
import { SquadPhoto } from './photo.tsx';
import { Scanner } from '../ui/scanner.tsx';
import { send, useStore } from './store.ts';

export function Lobby({ view }: { view: PlayerView }) {
  const { match, me, squad } = view;
  const board = useStore((s) => s.board);
  const toast = useStore((s) => s.toast);
  const [scanning, setScanning] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const invite = `${location.origin}/join/${match.code}?squad=${squad.code}`;
  // What the server would refuse, in the order in which it asks for it.
  const blocker = me.ready ? '' : me.mustShare && !me.sharing ? 'Turn on location first' : !match.config.practice && me.issues.some((i) => i.key === 'scanner' || i.key === 'shooter') ? 'Check your camera first' : '';
  const missing = ROLES.filter((r) => !squad.members.some((m) => m.role === r));

  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'Office Shadows', text: `Join ${squad.name} in Office Shadows`, url: invite });
      else { await navigator.clipboard.writeText(invite); toast('Invite link copied', 'good'); }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast(`Squad code: ${squad.code}`);
    }
  };

  return (
    <main className="page lobby">
      <header className="stack tight">
        <p className="soft">{match.campusName}{match.config.practice && '. Practice match'}</p>
        <p className="squad-number">{squadNumber(squad.number)}</p>
        <h1>{squad.name}</h1>
      </header>

      <Formation members={squad.members} me={me.id} onSwitch={(role) => send({ type: 'role', role })} />

      <SquadPhoto view={view} />

      <EquipmentCheck view={view} />
      <LocationGate view={view} />

      {missing.length > 0 && (
        <section className="invite">
          <div className="grow stack">
            <h3>{missing.length === 1 ? 'One more to go' : `${missing.length} more to go`}</h3>
            <p className="small">Teammates can scan this, or type squad code <strong className="code-text">{squad.code}</strong></p>
            <Button onClick={share}>Share invite</Button>
          </div>
          <div className="invite-qr"><Qr text={invite} label={`Invite to ${squad.name}`} /></div>
        </section>
      )}

      {match.config.shooter && match.config.badgeMode !== 'live' && (
        <section className="row apart wrap">
          <div className="grow"><h3>Target badge</h3><p className="small soft">{me.badgeNumber ? `You wear badge ${me.badgeNumber}.` : 'If you were given a printed badge, link it to your name.'}</p></div>
          {!me.badgeNumber && <Button onClick={() => setScanning(true)}><Icon name="scan" />Link badge</Button>}
        </section>
      )}

      {match.sampleCampus && <p className="banner">This is the built-in sample campus, not a real place.</p>}
      <Button kind="quiet" onClick={() => setLeaving(true)}>Leave squad</Button>
      <div className="ready-bar">
        <p className="small">{board.length} {board.length === 1 ? 'squad' : 'squads'} in the lobby. The Game Master starts the match.</p>
        <Button kind={me.ready ? 'quiet' : 'main'} disabled={blocker !== ''} onClick={() => send({ type: 'ready', ready: !me.ready })}>{me.ready ? 'I’m not ready' : blocker || 'I’m ready'}</Button>
      </div>

      {scanning && (
        <Scanner title="Link your badge" hint="Point at the QR on your printed badge." manualLabel="Code printed on the badge" onClose={() => setScanning(false)}
          onCode={async (code) => { if (await send({ type: 'bindBadge', code })) { setScanning(false); return true; } return false; }} />
      )}
      {leaving && (
        <Sheet title="Leave this squad?" onClose={() => setLeaving(false)}>
          <p>Your seat opens up for someone else. You can join again with a code.</p>
          <Button kind="danger" onClick={() => send({ type: 'leave' })}>Leave squad</Button>
        </Sheet>
      )}
    </main>
  );
}
