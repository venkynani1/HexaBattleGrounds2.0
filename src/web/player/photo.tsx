import { useEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import type { PlayerView } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { drawFramed, framedPhoto, openImage, PHOTO_HEIGHT, PHOTO_WIDTH, usePhoto } from '../lib/photo.ts';
import type { Framing } from '../lib/photo.ts';
import { Button, Sheet } from '../ui/common.tsx';
import { useStore } from './store.ts';

const clamp = (n: number) => Math.max(-1, Math.min(1, n));

/** The squad selfie. It is optional, and nothing waits for it. */
export function SquadPhoto({ view }: { view: PlayerView }) {
  const { photo, canPhoto, name } = view.squad;
  const token = useStore((s) => s.token) ?? undefined;
  const toast = useStore((s) => s.toast);
  const url = usePhoto(photo?.id, token);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [removing, setRemoving] = useState(false);
  const auth = { authorization: `Bearer ${token}` };

  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try { setImage(await openImage(file)); } catch { toast('That picture did not open. Try another one', 'warn'); }
  };
  const save = async (framing: Framing) => {
    try {
      await api('PUT', '/api/photo', await framedPhoto(image!, framing), auth);
      setImage(null);
    } catch (e) { toast((e as Error).message, 'warn'); }
  };
  const remove = async () => {
    try { await api('DELETE', '/api/photo', undefined, auth); setRemoving(false); } catch (e) { toast((e as Error).message, 'warn'); }
  };

  return (
    <section className="photo-card">
      {url && <img src={url} alt={`${name}, squad photo`} />}
      <div>
        <h3>{photo ? 'Squad photo' : 'Take a squad selfie'}</h3>
        <p className="small soft">{photo ? `Added by ${photo.by}. It goes on your memory card after the match.` : canPhoto ? 'Get everyone in the picture. It goes on your memory card after the match. You can play without one.' : 'The Boss takes it. It appears here when it is ready.'}</p>
        {canPhoto && <div className="row wrap"><Button kind={photo ? 'quiet' : 'main'} className="grow" onClick={() => camera.current?.click()}>{photo ? 'Take another' : 'Take selfie'}</Button><Button className="grow" onClick={() => gallery.current?.click()}>Choose a photo</Button></div>}
        {photo && <Button kind="quiet" onClick={() => setRemoving(true)}>Remove photo</Button>}
      </div>
      <input ref={camera} type="file" accept="image/*" capture="user" hidden aria-label="Squad selfie" onChange={(e) => void choose(e.target)} />
      <input ref={gallery} type="file" accept="image/*" hidden aria-label="Squad photo file" onChange={(e) => void choose(e.target)} />
      {image && <Framer image={image} onClose={() => setImage(null)} onSave={save} />}
      {removing && <Sheet title="Remove the squad photo?" onClose={() => setRemoving(false)}><p>It is deleted for everyone.</p><Button kind="danger" onClick={remove}>Remove photo</Button></Sheet>}
    </section>
  );
}

/** Preview, framing and consent before any picture leaves the phone. */
export function Framer({ image, onClose, onSave, onRetake, title = 'Frame your squad', agree = 'Everyone in this photo agrees to our squad and the Game Master having it, and to teammates sharing it', children }: {
  image: HTMLImageElement; onClose: () => void; onSave: (f: Framing) => Promise<void>; onRetake?: () => void; title?: string; agree?: string; children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; from: Framing } | null>(null);
  const [framing, setFraming] = useState<Framing>({ zoom: 1, x: 0, y: 0 });
  const [agreed, setAgreed] = useState(false);
  useEffect(() => { drawFramed(canvas.current!.getContext('2d')!, image, framing, { x: 0, y: 0, w: PHOTO_WIDTH, h: PHOTO_HEIGHT }); }, [image, framing]);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const width = e.currentTarget.clientWidth;
    const { x, y, from } = drag.current;
    setFraming({ ...from, x: clamp(from.x - ((e.clientX - x) / width) * 2), y: clamp(from.y - ((e.clientY - y) / width) * 2) });
  };
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="photo-frame" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, from: framing }; }} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <canvas ref={canvas} width={PHOTO_WIDTH} height={PHOTO_HEIGHT} aria-label="Preview of the photo" />
      </div>
      <div className="photo-zoom"><label htmlFor="zoom">Zoom</label><input id="zoom" type="range" min="1" max="3" step="0.01" value={framing.zoom} onChange={(e) => setFraming({ ...framing, zoom: Number(e.target.value) })} /><span className="small soft">Drag the picture to move it.</span></div>
      <label className="check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />{agree}</label>
      {children}
      <div className="row wrap">{onRetake && <Button className="grow" onClick={onRetake}>Take it again</Button>}<Button kind="main" className="grow" disabled={!agreed} onClick={() => onSave(framing)}>Use this photo</Button></div>
    </Sheet>
  );
}
