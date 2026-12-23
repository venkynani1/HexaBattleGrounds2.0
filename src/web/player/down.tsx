import { useState } from 'react';
import type { FormEvent } from 'react';
import type { PlayerView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { Button, Countdown } from '../ui/common.tsx';
import { send } from './store.ts';

export function Down({ view }: { view: PlayerView }) {
  const { me, squad, match } = view;
  const [answer, setAnswer] = useState('');
  const now = useMatchNow();
  const { recovery } = me;
  const medic = squad.members.find((m) => m.role === 'medic' && m.id !== me.id);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!answer.trim()) return;
    await send({ type: 'recover', answer });
    setAnswer('');
  };
  return (
    <div className="cover down" role="dialog" aria-modal="true" aria-label="Knocked out">
      <h1>Knocked out</h1>
      <p className="huge"><Countdown to={me.recoverAt ?? 0} /></p>
      <p>Stay where you are. You come back with {match.config.recoveryHp} HP.{medic && medic.hp > 0 && ` ${medic.name}, The Clutch, can revive you sooner at this station.`}</p>
      {recovery && !recovery.used && (
        <form className="stack recovery" onSubmit={(e) => void submit(e)}>
          <label htmlFor="recovery">Solve this once to come back 15 seconds sooner</label>
          <p className="prompt">{recovery.prompt}</p>
          <div className="row">
            <input id="recovery" value={answer} onChange={(e) => setAnswer(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={20} />
            <Button type="submit" kind="main" disabled={recovery.retryAt > now}>{recovery.retryAt > now ? <Countdown to={recovery.retryAt} /> : 'Check'}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
