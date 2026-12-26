import { useEffect, useState } from 'react';
import type { BadgeResult, PlayerView } from '../../shared/protocol.ts';
import { Button, Qr } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { Scanner } from '../ui/scanner.tsx';
import { send } from './store.ts';

export function Badge({ view, onClose }: { view: PlayerView; onClose: () => void }) {
  const { me, match } = view;
  const live = match.config.badgeMode !== 'printed';
  const [token, setToken] = useState('');
  const [linking, setLinking] = useState(false);

  useEffect(() => {
    if (!live) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const refresh = async () => {
      const badge = await send<BadgeResult>({ type: 'badge' }, true);
      if (stopped) return;
      setToken(badge?.token ?? '');
      timer = setTimeout(() => void refresh(), badge ? badge.expiresInMs + 150 : 2_000);
    };
    void refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [live]);

  if (linking) {
    return (
      <Scanner title="Link your badge" hint="Point at the QR on your printed badge." manualLabel="Code printed on the badge" onClose={() => setLinking(false)}
        onCode={async (code) => { if (await send({ type: 'bindBadge', code })) { setLinking(false); return true; } return false; }} />
    );
  }
  return (
    <div className="badge-screen" role="dialog" aria-modal="true" aria-label="My target badge">
      <header><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><Icon name="back" size={26} /></button><h2>{me.name}</h2></header>
      {live && (token ? <div className="badge-code"><Qr text={token} label="Target badge" /></div> : <p className="badge-wait">Getting your badge…</p>)}
      <p>{live ? 'Hold this against your chest, facing out. It changes every few seconds.' : 'This match uses printed badges. Wear yours where it can be seen.'}</p>
      <p className="tabular"><strong>{me.hp} HP</strong>{me.badgeNumber && ` · Printed badge ${me.badgeNumber}`}</p>
      {match.config.badgeMode !== 'live' && !me.badgeNumber && <Button onClick={() => setLinking(true)}>Link a printed badge</Button>}
    </div>
  );
}
