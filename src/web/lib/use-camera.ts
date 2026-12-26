import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { CameraError, openCamera, watchCodes } from './camera.ts';
import type { CameraTrouble, Facing, SeenCode } from './camera.ts';

export interface CodeCamera {
  problem: string; trouble: CameraTrouble | null;
  track: RefObject<MediaStreamTrack | null>;
  retry(): void;
  /** Changes to the other camera, on phones that have one. */
  flip: (() => void) | null;
}

/**
 * A camera that looks for QR codes for as long as its screen is open. It lets go of the camera when the page is hidden,
 * so that other apps can use it and no light stays on, and takes it back afterwards.
 */
export function useCodeCamera(video: RefObject<HTMLVideoElement | null>, on: {
  codes: (codes: SeenCode[], video: HTMLVideoElement) => void; open?: (track: MediaStreamTrack | null) => void; stop?: () => void;
}): CodeCamera {
  const [trouble, setTrouble] = useState<{ text: string; kind: CameraTrouble } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [facing, setFacing] = useState<Facing>('environment');
  const [several, setSeveral] = useState(false);
  const track = useRef<MediaStreamTrack | null>(null);
  const handlers = useRef(on);
  useEffect(() => { handlers.current = on; });

  useEffect(() => {
    let stream: MediaStream | undefined;
    let stopWatching: (() => void) | undefined;
    /** Each start gets a number, so that a camera that opens late, for a screen that has gone, is let go at once. */
    let turn = 0;
    const stop = () => {
      turn += 1;
      stopWatching?.();
      stopWatching = undefined;
      for (const t of stream?.getTracks() ?? []) t.stop();
      stream = undefined;
      track.current = null;
      handlers.current.stop?.();
    };
    const start = () => {
      const mine = ++turn;
      setTrouble(null);
      openCamera(video.current!, facing).then((s) => {
        if (mine !== turn) { for (const t of s.getTracks()) t.stop(); return; }
        stream = s;
        track.current = s.getVideoTracks()[0] ?? null;
        // Another app, or a phone call, can take the camera away.
        track.current?.addEventListener('ended', () => { if (mine === turn) { stop(); setTrouble({ kind: 'busy', text: 'The camera stopped. Another app may be using it.' }); } });
        const node = video.current!;
        stopWatching = watchCodes(node, (codes) => handlers.current.codes(codes, node));
        handlers.current.open?.(track.current);
        void navigator.mediaDevices.enumerateDevices?.().then((all) => setSeveral(all.filter((d) => d.kind === 'videoinput').length > 1)).catch(() => undefined);
      }, (e: unknown) => {
        if (mine === turn) setTrouble(e instanceof CameraError ? { kind: e.trouble, text: e.message } : { kind: 'busy', text: 'The camera did not start. Try again.' });
      });
    };
    const seen = () => { if (document.hidden) stop(); else if (!stream) start(); };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', seen);
    return () => { document.removeEventListener('visibilitychange', seen); stop(); };
  }, [video, attempt, facing]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const flip = useCallback(() => setFacing((f) => (f === 'environment' ? 'user' : 'environment')), []);
  return { problem: trouble?.text ?? '', trouble: trouble?.kind ?? null, track, retry, flip: several ? flip : null };
}
