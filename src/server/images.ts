import { must } from './engine/state.ts';

/*
 * Every photo that a phone sends is decoded and drawn again here, whatever the phone did to it before. That proves it
 * is a picture, and leaves behind the place, the time and the phone's name that cameras write into their files.
 */

const LONGEST_SIDE = 1280;
/** More than any phone page sends, and small enough that a crafted file cannot fill the memory. */
const MAX_PIXELS = 24_000_000;
const MAX_WAITING = 40;

type Sharp = (typeof import('sharp'))['default'];
let loading: Promise<Sharp | null> | undefined;
const load = (): Promise<Sharp | null> => (loading ??= import('sharp').then((m) => {
  // One picture at a time keeps the match itself quick, on small servers too.
  m.default.concurrency(1);
  m.default.cache(false);
  return m.default;
}, (error: unknown) => {
  console.error('Photos are switched off, because the image library did not load:', error instanceof Error ? error.message : error);
  return null;
}));

/** Trusts the bytes, not the label. */
export function imageType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

let turn: Promise<unknown> = Promise.resolve();
let waiting = 0;

/** Runs pictures one after another, in the order in which they arrived. */
export function inOrder<T>(run: () => Promise<T>): Promise<T> {
  must(waiting < MAX_WAITING, 'busy', 'Many photos are arriving at once. Try again in a few seconds');
  waiting += 1;
  const next = turn.then(run, run).finally(() => { waiting -= 1; });
  turn = next.catch(() => undefined);
  return next;
}

export async function redraw(bytes: unknown, limit: number): Promise<Buffer> {
  must(Buffer.isBuffer(bytes) && imageType(bytes) === 'image/jpeg' && bytes.length <= limit, 'bad_image', 'That picture could not be used. Take another one');
  const sharp = await load();
  must(sharp, 'no_photos', 'This server cannot take photos');
  try {
    // Sharp leaves out all metadata unless it is asked to keep it. rotate() applies the camera's own turn first.
    return await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).rotate()
      .resize(LONGEST_SIDE, LONGEST_SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
  } catch {
    must(false, 'bad_image', 'That picture could not be used. Take another one');
  }
}
