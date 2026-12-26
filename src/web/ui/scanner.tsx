import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { feedback } from '../lib/feedback.ts';
import { useCodeCamera } from '../lib/use-camera.ts';
import { Button } from './common.tsx';
import { Icon } from './icons.tsx';

/** A full-screen QR reader. `onCode` returns true once a code is accepted, which ends the scan. */
export function Scanner({ title, hint, manualLabel, onCode, onClose }: {
  title: string; hint: string; manualLabel: string; onCode: (code: string) => Promise<boolean>; onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const handler = useRef(onCode);
  useEffect(() => { handler.current = onCode; }, [onCode]);
  const [torch, setTorch] = useState<boolean | null>(null);
  const [manual, setManual] = useState('');
  const asking = useRef({ busy: false, last: '', at: 0 });

  const { problem, track, retry, flip } = useCodeCamera(video, { codes: (codes) => {
    const code = codes[0]?.text;
    const ask = asking.current;
    // The same code stays in view for many frames, so ask the server about it only now and then.
    if (!code || ask.busy || (code === ask.last && Date.now() - ask.at < 4_000)) return;
    ask.busy = true;
    ask.last = code;
    void handler.current(code).then((ok) => { feedback(ok ? 'good' : 'miss'); ask.at = Date.now(); ask.busy = false; });
  }, open: (opened) => {
    const can = opened?.getCapabilities?.() as { torch?: boolean } | undefined;
    setTorch(can?.torch ? false : null);
  } });

  const toggleTorch = async () => {
    try {
      await track.current?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch { setTorch(null); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (manual.trim().length >= 4) feedback((await onCode(manual.trim())) ? 'good' : 'miss');
  };

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label={title}>
      <video ref={video} playsInline muted autoPlay />
      <div className="scan-frame" aria-hidden="true" />
      <header>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close camera"><Icon name="back" size={26} /></button>
        <h2 className="grow">{title}</h2>
        {flip && <button type="button" className="icon-button" onClick={flip} aria-label="Use the other camera"><Icon name="flip" size={26} /></button>}
        {torch !== null && <button type="button" className="icon-button" onClick={() => void toggleTorch()} aria-pressed={torch} aria-label="Torch"><Icon name="torch" size={26} /></button>}
      </header>
      <form className="camera-foot" onSubmit={(e) => void submit(e)}>
        {problem ? <><p className="error" role="alert">{problem}</p><Button onClick={retry}>Try the camera again</Button></> : <p>{hint} Stand still first.</p>}
        <div className="row">
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or type the code" aria-label={manualLabel} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40} />
          <Button type="submit" disabled={manual.trim().length < 4}>Enter</Button>
        </div>
      </form>
    </div>
  );
}
