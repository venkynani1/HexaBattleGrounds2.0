import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CameraError, openCamera, watchCodes } from '../lib/camera.ts';
import { feedback } from '../lib/feedback.ts';
import { Button } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';

/** A full-screen QR reader. `onCode` returns true once a code is accepted, which ends the scan. */
export function Scanner({ title, hint, manualLabel, onCode, onClose }: {
  title: string; hint: string; manualLabel: string; onCode: (code: string) => Promise<boolean>; onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const handler = useRef(onCode);
  useEffect(() => { handler.current = onCode; }, [onCode]);
  const [problem, setProblem] = useState('');
  const [torch, setTorch] = useState<boolean | null>(null);
  const [manual, setManual] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let stopWatching: (() => void) | undefined;
    let busy = false;
    let last = '';
    let lastAt = 0;
    setProblem('');
    openCamera(video.current!).then((s) => {
      if (stopped) { for (const t of s.getTracks()) t.stop(); return; }
      stream = s;
      track.current = s.getVideoTracks()[0] ?? null;
      const can = track.current?.getCapabilities?.() as { torch?: boolean } | undefined;
      setTorch(can?.torch ? false : null);
      stopWatching = watchCodes(video.current!, (codes) => {
        const code = codes[0]?.text;
        // The same code stays in view for many frames, so ask the server about it only now and then.
        if (!code || busy || (code === last && Date.now() - lastAt < 4_000)) return;
        busy = true;
        last = code;
        void handler.current(code).then((ok) => { feedback(ok ? 'good' : 'miss'); lastAt = Date.now(); busy = false; });
      });
    }, (e: unknown) => { if (!stopped) setProblem(e instanceof CameraError ? e.message : 'The camera did not start. Try again.'); });
    return () => {
      stopped = true;
      stopWatching?.();
      for (const t of stream?.getTracks() ?? []) t.stop();
    };
  }, [attempt]);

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
        {torch !== null && <button type="button" className="icon-button" onClick={() => void toggleTorch()} aria-pressed={torch} aria-label="Torch"><Icon name="torch" size={26} /></button>}
      </header>
      <form className="camera-foot" onSubmit={(e) => void submit(e)}>
        {problem ? <><p className="error" role="alert">{problem}</p><Button onClick={() => setAttempt(attempt + 1)}>Try the camera again</Button></> : <p>{hint} Stand still first.</p>}
        <div className="row">
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or type the code" aria-label={manualLabel} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40} />
          <Button type="submit" disabled={manual.trim().length < 4}>Enter</Button>
        </div>
      </form>
    </div>
  );
}
