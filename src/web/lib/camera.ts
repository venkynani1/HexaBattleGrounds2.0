import type { DecodeReply, DecodeRequest } from './decoder.worker.ts';

export interface SeenCode { text: string; corners: { x: number; y: number }[]; centre: { x: number; y: number } }

export type CameraTrouble = 'denied' | 'none' | 'busy';
export class CameraError extends Error {
  readonly trouble: CameraTrouble;
  constructor(trouble: CameraTrouble, message: string) { super(message); this.trouble = trouble; }
}
export type Facing = 'environment' | 'user';

export async function openCamera(video: HTMLVideoElement, facing: Facing = 'environment'): Promise<MediaStream> {
  if (!window.isSecureContext) throw new CameraError('none', 'The camera only works on a secure (https) address. Ask the Game Master for the right link.');
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('none', 'This browser cannot use the camera. Try Chrome or Safari.');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError') throw new CameraError('denied', 'Camera access is blocked. Allow it for this site in your browser settings, then try again.');
    if (name === 'NotFoundError') throw new CameraError('none', 'No camera was found on this device.');
    if (name === 'NotReadableError') throw new CameraError('busy', 'Another app is using the camera. Close it and try again.');
    throw new CameraError('busy', 'The camera did not start. Try again.');
  }
  video.srcObject = stream;
  await video.play().catch(() => undefined);
  return stream;
}

/**
 * Reads QR codes from a playing video. It switches between a wide view, for a code close by, and a full-detail crop of
 * the centre, for a small badge further away. Pictures are read on the phone and never sent anywhere.
 */
export function watchCodes(video: HTMLVideoElement, onCodes: (codes: SeenCode[]) => void): () => void {
  const worker = new Worker(new URL('./decoder.worker.ts', import.meta.url), { type: 'module' });
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  let running = true;
  let id = 0;
  let close = false;
  let frame = { x: 0, y: 0, scale: 1 };
  let misses = 0;

  const next = () => {
    if (!running) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h || video.readyState < 2) { setTimeout(next, 80); return; }
    const side = Math.min(w, h) * (close ? 0.5 : 1);
    const out = Math.round(Math.min(side, 720));
    frame = { x: (w - side) / 2, y: (h - side) / 2, scale: side / out };
    canvas.width = canvas.height = out;
    context.drawImage(video, frame.x, frame.y, side, side, 0, 0, out, out);
    const pixels = context.getImageData(0, 0, out, out).data.buffer as ArrayBuffer;
    worker.postMessage({ id: ++id, width: out, height: out, pixels } satisfies DecodeRequest, [pixels]);
  };
  worker.addEventListener('message', (event: MessageEvent<DecodeReply>) => {
    if (!running) return;
    const codes = event.data.codes.map(({ text, corners }) => {
      const points = corners.map((p) => ({ x: frame.x + p.x * frame.scale, y: frame.y + p.y * frame.scale }));
      return { text, corners: points, centre: { x: points.reduce((s, p) => s + p.x, 0) / 4, y: points.reduce((s, p) => s + p.y, 0) / 4 } };
    });
    // Stay with the view that works. Change over only once it stops finding anything.
    if (codes.length) { misses = 0; onCodes(codes); } else {
      misses += 1;
      close = !close;
      if (misses >= 2) onCodes([]);
    }
    setTimeout(next, 60);
  });
  next();
  return () => { running = false; worker.terminate(); };
}

/** Maps a point in the video to the screen, for a video drawn with object-fit: cover. */
export function coverMapper(video: HTMLVideoElement): (p: { x: number; y: number }) => { x: number; y: number } {
  const box = video.getBoundingClientRect();
  const scale = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
  const dx = (box.width - video.videoWidth * scale) / 2;
  const dy = (box.height - video.videoHeight * scale) / 2;
  return (p) => ({ x: p.x * scale + dx, y: p.y * scale + dy });
}
