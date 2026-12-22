import { useState } from 'react';
import { ROLE_INFO, ROLES } from '../../shared/constants.ts';
import type { PlayerView } from '../../shared/protocol.ts';
import { Button, Qr, Sheet } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { Scanner } from './scanner.tsx';
import { send, useStore } from './store.ts';

export function Lobby({ view }: { view: PlayerView }) {
  const { match, me, squad } = view;
  const board = useStore((s) => s.board);
  const toast = useStore((s) => s.toast);
  const [scanning, setScanning] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const invite = `${location.origin}/join/${match.code}?squad=${squad.code}`;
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
    <main className="page">
      <header className="stack">
        <p className="soft">{match.campusName}{match.config.practice && '. Practice match'}</p>
        <h1>{squad.name}</h1>
        {match.sampleCampus && <p className="banner">This is the built-in sample campus, not a real place.</p>}
      </header>

      <ul className="roster">
        {ROLES.map((r) => {
          const m = squad.members.find((x) => x.role === r);
          return (
            <li key={r} className={`role-${r} ${m ? '' : 'empty'}`}>
              <span className="role-mark"><Icon name={r} /></span>
              <span className="grow"><strong>{m ? m.name : 'Open'}{m?.id === me.id && ' (you)'}</strong><span className="small soft">{ROLE_INFO[r].name}</span></span>
              {m ? <span className={`small ${m.ready ? 'good' : 'soft'}`}>{!m.online ? 'Offline' : m.ready ? 'Ready' : 'Not ready'}</span>
                : <Button kind="quiet" className="small" onClick={() => send({ type: 'role', role: r })}>Switch to this</Button>}
            </li>
          );
        })}
      </ul>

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

      {match.config.badgeMode !== 'live' && (
        <section className="row apart wrap">
          <div className="grow"><h3>Target badge</h3><p className="small soft">{me.badgeNumber ? `You wear badge ${me.badgeNumber}.` : 'If you were given a printed badge, link it to your name.'}</p></div>
          {!me.badgeNumber && <Button onClick={() => setScanning(true)}><Icon name="scan" />Link badge</Button>}
        </section>
      )}

      <div className="stack">
        <Button kind={me.ready ? 'quiet' : 'main'} onClick={() => send({ type: 'ready', ready: !me.ready })}>{me.ready ? 'I’m not ready' : 'I’m ready'}</Button>
        <p className="small soft centre-text">{board.length} {board.length === 1 ? 'squad' : 'squads'} in the lobby. The Game Master starts the match.</p>
        <Button kind="quiet" onClick={() => setLeaving(true)}>Leave squad</Button>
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
