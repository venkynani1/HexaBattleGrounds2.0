import { useEffect, useRef, useState } from 'react';
import { SHOOTER } from '../../shared/constants.ts';
import type { PlayerView } from '../../shared/protocol.ts';
import { CameraError, openCamera } from '../lib/camera.ts';
import { Button } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import type { IconName } from '../ui/icons.tsx';
import { send, useStore } from './store.ts';

/**
 * Checks this phone before the match. The camera comes on only when the player asks for it, shows for a moment that it
 * works, and is off again before anything is sent. No picture is kept or sent.
 */
export function EquipmentCheck({ view }: { view: PlayerView }) {
  const { me, match } = view;
  const online = useStore((s) => s.online);
  const [looking, setLooking] = useState(false);
  const [help, setHelp] = useState('');
  const shoots = match.config.shooter && me.role === SHOOTER;
  const cameraText = me.camera === 'ok' ? 'Works, and is off again' : me.typed ? 'Not needed. You type the code under each QR' : me.camera === 'denied' ? 'Blocked for this page' : me.camera === 'none' ? 'Not found or in use' : 'Not checked yet';
  const cameraFine = me.camera === 'ok' || (me.typed && !shoots);
  return (
    <section className="equipment">
      <h3>Check your phone</h3>
      <ul>
        <Row icon="pulse" name="Connection" fine={online} text={online ? 'Connected' : 'Reconnecting'} />
        <Row icon="camera" name="Camera" fine={cameraFine} text={cameraText}>
          {me.camera !== 'ok' && <Button kind={cameraFine ? 'quiet' : 'main'} onClick={() => { setHelp(''); setLooking(true); }}>{me.camera ? 'Check again' : 'Check camera'}</Button>}
        </Row>
        {match.config.hunt && <Row icon="locate" name="Location" fine={me.sharing || !me.mustShare} text={me.sharing ? 'Shared during the match' : me.mustShare ? 'Needed. See below' : 'QR codes only'} />}
      </ul>
      {help && <p className="small warn" role="status">{help}</p>}
      {(me.camera === 'denied' || me.camera === 'none') && !cameraFine && <p className="small">{shoots ? 'The Boss needs a camera to shoot. Swap roles with a teammate, or tell the Game Master.' : 'No camera? Tell the Game Master, who can let you type the codes printed under each QR.'}</p>}
      {match.config.shooter && <label className="check"><input type="checkbox" checked={!me.noTarget} onChange={(e) => void send({ type: 'target', on: e.target.checked })} />Rivals may aim at my badge. Without this, nobody can hit you, and you cannot shoot</label>}
      {looking && <CameraTest onDone={(found, text) => { setLooking(false); setHelp(text); void send({ type: 'check', camera: found }); }} />}
    </section>
  );
}

function Row({ icon, name, fine, text, children }: { icon: IconName; name: string; fine: boolean; text: string; children?: React.ReactNode }) {
  return <li className={fine ? 'fine' : 'todo'}><Icon name={fine ? 'check' : icon} size={24} /><span className="grow"><strong>{name}</strong><span className="small">{text}</span></span>{children}</li>;
}

const SHOWN_MS = 900;

function CameraTest({ onDone }: { onDone: (camera: 'ok' | 'denied' | 'none', text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    let stream: MediaStream | undefined;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = () => { for (const t of stream?.getTracks() ?? []) t.stop(); };
    openCamera(video.current!).then((s) => {
      stream = s;
      if (gone) { release(); return; }
      timer = setTimeout(() => {
        const works = (video.current?.videoWidth ?? 0) > 0;
        release();
        done.current(works ? 'ok' : 'none', works ? '' : 'The camera opened but showed no picture. Close other camera apps and check again.');
      }, SHOWN_MS);
    }, (e: unknown) => {
      if (!gone) done.current(e instanceof CameraError && e.trouble === 'denied' ? 'denied' : 'none', (e as Error).message);
    });
    return () => { gone = true; clearTimeout(timer); release(); };
  }, []);
  return <div className="camera camera-test" role="dialog" aria-modal="true" aria-label="Camera check"><video ref={video} playsInline muted autoPlay /><p>Checking the camera. It turns itself off.</p></div>;
}
