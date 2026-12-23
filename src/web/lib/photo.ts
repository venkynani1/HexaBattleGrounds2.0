import { useEffect, useState } from 'react';
import { photoImage } from './api.ts';

export const PHOTO_WIDTH = 1200;
export const PHOTO_HEIGHT = 900;
/** The server takes pictures up to 600 KB. */
const TARGET_BYTES = 450 * 1024;

export async function openImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  // Once decoded, the picture no longer needs its address.
  try { await image.decode(); } finally { URL.revokeObjectURL(url); }
  return image;
}

export interface Framing { zoom: number; x: number; y: number }

/** Fills the frame. x and y go from -1 to 1 and move the picture as far as its edges allow. */
export function drawFramed(g: CanvasRenderingContext2D, image: HTMLImageElement, { zoom, x, y }: Framing, box: { x: number; y: number; w: number; h: number }): void {
  const scale = Math.max(box.w / image.naturalWidth, box.h / image.naturalHeight) * zoom;
  const w = box.w / scale;
  const h = box.h / scale;
  g.drawImage(image, ((image.naturalWidth - w) / 2) * (1 + x), ((image.naturalHeight - h) / 2) * (1 + y), w, h, box.x, box.y, box.w, box.h);
}

export const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((done, fail) => { canvas.toBlob((b) => (b ? done(b) : fail(new Error('The picture could not be made'))), type, quality); });

/** A fresh JPEG of what is in the frame. Redrawing it leaves behind the place and time a camera stores in its files. */
export async function framedPhoto(image: HTMLImageElement, framing: Framing): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_WIDTH;
  canvas.height = PHOTO_HEIGHT;
  drawFramed(canvas.getContext('2d')!, image, framing, { x: 0, y: 0, w: PHOTO_WIDTH, h: PHOTO_HEIGHT });
  let out = await toBlob(canvas, 'image/jpeg', 0.85);
  for (let q = 0.7; out.size > TARGET_BYTES && q > 0.3; q -= 0.15) out = await toBlob(canvas, 'image/jpeg', q);
  return out;
}

export function usePhoto(id: string | null | undefined, token?: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!id) return undefined;
    let made = '';
    let current = true;
    photoImage(id, token).then((b) => { if (current) { made = URL.createObjectURL(b); setUrl(made); } }).catch(() => undefined);
    return () => { current = false; if (made) URL.revokeObjectURL(made); };
  }, [id, token]);
  return url;
}
