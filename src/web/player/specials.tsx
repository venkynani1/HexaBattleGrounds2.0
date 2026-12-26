import { useRef, useState } from 'react';
import { EVENT_MISSION, HOLDERS, SPECIAL_INFO } from '../../shared/constants.ts';
import type { PlayerView, SpecialView } from '../../shared/protocol.ts';
import { api, ApiError } from '../lib/api.ts';
import { useMatchNow } from '../lib/clock.ts';
import { framedPhoto, openImage } from '../lib/photo.ts';
import type { Framing } from '../lib/photo.ts';
import { Button, Countdown, Meter } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { AnswerForm } from './missions.tsx';
import { Framer } from './photo.tsx';
import { send, useStore } from './store.ts';

/** Surprise events with rules of their own. What the squad has to do, how long is left, and how it stands. */
export function Specials({ view, onScan }: { view: PlayerView; onScan: () => void }) {
  return <>{view.specials.filter((ev) => ev.forUs).map((ev) => <Special key={ev.id} ev={ev} view={view} onScan={onScan} />)}</>;
}

function Special({ ev, view, onScan }: { ev: SpecialView; view: PlayerView; onScan: () => void }) {
  if (!ev.running && !ev.photo) {
    return <p className="special-soon"><Icon name="star" /><span><strong>{ev.name}</strong> starts in <Countdown to={ev.startsAt} /></span></p>;
  }
  // A running transmission is played on its own card further down.
  if (ev.kind === 'transmission' && ev.started && view.missions.some((m) => m.id === EVENT_MISSION + ev.id && m.status === 'active')) return null;
  return (
    <section className={`mission event special ${ev.kind} ${ev.won ? 'won' : ''}`}>
      <header>
        <span className="kind"><Icon name="star" size={34} /></span>
        <div className="grow"><h3>{ev.name}</h3><p className="small soft">{ev.running ? <>Surprise event. Ends in <Countdown to={ev.until} /></> : 'Over. Entries are being judged'}</p></div>
        <strong className="reward">{ev.won ? <Icon name="check" label="Won" /> : `+${ev.points}`}</strong>
      </header>
      <p>{ev.text || SPECIAL_INFO[ev.kind].blurb}</p>
      {ev.hint && <p className="hint-line"><Icon name="gunner" size={18} />{ev.hint}</p>}
      {ev.won ? <p className="good"><strong>Your squad has the reward.</strong></p> : <Play ev={ev} view={view} onScan={onScan} />}
      {ev.hintCost !== null && !ev.won && view.progress !== null && (
        <Button className="role-button role-gunner" disabled={view.squad.score < ev.hintCost} onClick={() => send({ type: 'event.hint', eventId: ev.id })}><Icon name="gunner" />Buy a hint for the squad, {ev.hintCost} points</Button>
      )}
    </section>
  );
}

function Play({ ev, view, onScan }: { ev: SpecialView; view: PlayerView; onScan: () => void }) {
  const { me } = view;
  switch (ev.kind) {
    case 'golden': case 'landmark': return <Button kind="main" onClick={onScan}><Icon name="scan" />Scan it</Button>;
    case 'transmission': return ev.started ? <p className="soft">Your squad has had its try.</p> : <Button kind="main" onClick={() => send({ type: 'event.start', eventId: ev.id })}>Open the message. The time starts now</Button>;
    case 'sync': return ev.sync && (
      <>
        <p className="small soft">{ev.sync.needed} of you, checked in at the same station, within {view.match.config.syncWindowSec} seconds of each other.</p>
        <Button kind="main" className="sync" disabled={!me.presence} onClick={() => send({ type: 'event.confirm', eventId: ev.id })}>{!me.presence ? 'Check in first' : ev.sync.confirmed.includes(me.id) ? 'Pressed' : 'Press together'}</Button>
        <p className="small" role="status">{ev.sync.confirmed.length} of {ev.sync.needed} pressed</p>
      </>
    );
    case 'control': return ev.hold && (
      <div className="stack tight">
        <span className="row apart"><strong>{ev.hold.station}</strong><span className="tabular">{Math.floor(ev.hold.heldMs / 1000)} of {ev.hold.needMs / 1000} s</span></span>
        <Meter value={ev.hold.heldMs} max={ev.hold.needMs} label="Time held" />
        <p className="small" role="status">{ev.hold.contested ? 'Contested. Rivals hold it too, so nobody’s time runs. Stay calm and leave each other room.' : ev.hold.holding ? `You are holding it. At least ${HOLDERS} of you have to stay checked in.` : 'Scan there to hold it. If everyone leaves for a minute, the time held is lost.'}</p>
      </div>
    );
    case 'photo': return <PhotoEntry ev={ev} />;
  }
}

/** Letters and digits, made here, so that an upload that is sent twice is still one entry. */
const newPhotoId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

function PhotoEntry({ ev }: { ev: SpecialView }) {
  const token = useStore((s) => s.token);
  const toast = useStore((s) => s.toast);
  const camera = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [typing, setTyping] = useState(false);
  const photoId = useRef('');
  const now = useMatchNow();
  const entry = ev.photo!;
  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    photoId.current = newPhotoId();
    try { setImage(await openImage(file)); } catch { toast('That picture did not open. Try again', 'warn'); }
  };
  const upload = async (framing: Framing) => {
    const picture = await framedPhoto(image!, framing);
    for (let attempt = 1; ; attempt++) {
      try {
        const { seq } = await api<{ seq: number }>('PUT', `/api/event-photo/${ev.id}/${photoId.current}`, picture, { authorization: `Bearer ${token}` });
        setImage(null);
        toast(`Photo received. It is number ${seq} in line`, 'good');
        return;
      } catch (e) {
        const lost = e instanceof ApiError && e.status === 0;
        // The same id again: the server gives the same place in line, and never counts it twice.
        if (lost && attempt < 3) continue;
        toast(lost ? 'The photo did not get through. It is still here, so try again' : (e as Error).message, 'warn');
        return;
      }
    }
  };
  if (entry.status === 'pending') return <p className="tell" role="status">Your entry is number {entry.seq} in line. The Game Master judges them in the order they arrived.</p>;
  if (entry.status === 'approved') return <p className="tell">Your entry was accepted, but an earlier one won.</p>;
  return (
    <>
      {entry.status === 'rejected' && <p className="small warn">Not accepted: {entry.reason || 'it does not show the prop'}. {ev.running && 'You can enter again.'}</p>}
      {ev.running && (
        <>
          <p className="small soft">Only the prop. No faces of people outside your squad, no screens, badges or number plates. The photo goes to the Game Master only, and is deleted within a day.</p>
          <div className="row wrap">
            <Button kind="main" className="grow" onClick={() => camera.current?.click()}><Icon name="camera" />Take the photo</Button>
            <Button className="grow" onClick={() => setTyping(!typing)}>Type the prop’s word instead</Button>
          </div>
          {typing && <AnswerForm lockedUntil={entry.lockedUntil > now ? entry.lockedUntil : 0} onAnswer={(answer) => send({ type: 'event.answer', eventId: ev.id, answer })} />}
        </>
      )}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Prop photo" onChange={(e) => void choose(e.target)} />
      {image && (
        <Framer image={image} title="Check your photo" onClose={() => setImage(null)} onSave={upload} onRetake={() => { setImage(null); camera.current?.click(); }}
          agree="This shows only the game’s prop, and anyone in it agrees to the Game Master seeing it" />
      )}
    </>
  );
}
