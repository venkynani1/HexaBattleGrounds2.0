import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** No 0/O, 1/I/L or U, so that a code read aloud or off paper is never ambiguous. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

export const readableCode = (length: number): string =>
  Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

export const newId = (): string => randomBytes(9).toString('base64url');
export const newSecret = (): string => randomBytes(32).toString('base64url');

export type Random = () => number;
export const secureRandom: Random = () => randomInt(2 ** 32) / 2 ** 32;

/** The same text always gives the same numbers. */
export function seededRandom(text: string): Random {
  const seed = createHash('sha256').update(text).digest();
  let [a, b, c, d] = [seed.readInt32LE(0), seed.readInt32LE(4), seed.readInt32LE(8), seed.readInt32LE(12)];
  return () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = ((c << 21) | (c >>> 11)) + t | 0;
    return (t >>> 0) / 2 ** 32;
  };
}

export const between = (r: Random, min: number, max: number): number => min + Math.floor(r() * (max - min + 1));
export const pick = <T>(r: Random, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
export function shuffle<T>(r: Random, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export const STATION_PREFIX = 'OSC1:';
export const TAG_PREFIX = 'OST1:';
export const LIVE_PREFIX = 'OSL1:';
export const PASS_PREFIX = 'OSP1:';

/** Accepts either the full QR text or the short code printed under it. */
export function stripPrefix(text: string, prefix: string): string {
  const t = text.trim();
  return (t.toUpperCase().startsWith(prefix) ? t.slice(prefix.length) : t).toUpperCase().replace(/[\s-]/g, '');
}

const mac = (secret: string, body: string): string => createHmac('sha256', secret).update(body).digest('base64url').slice(0, 14);

/** A target badge that changes every few seconds, so a photo of it is soon worthless. */
export function signLiveBadge(secret: string, playerId: string, clock: number, rotationMs: number): { token: string; expiresInMs: number } {
  const slot = Math.floor(clock / rotationMs);
  const body = `${playerId}.${slot.toString(36)}`;
  return { token: `${LIVE_PREFIX}${body}.${mac(secret, body)}`, expiresInMs: (slot + 1) * rotationMs - clock };
}

export function readLiveBadge(secret: string, token: string, clock: number, rotationMs: number): { playerId: string; fresh: boolean } | null {
  if (!token.startsWith(LIVE_PREFIX)) return null;
  const [playerId, slotText, signature] = token.slice(LIVE_PREFIX.length).split('.');
  if (!playerId || !slotText || !signature) return null;
  const expected = Buffer.from(mac(secret, `${playerId}.${slotText}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const age = Math.floor(clock / rotationMs) - Number.parseInt(slotText, 36);
  return { playerId, fresh: age === 0 || age === 1 };
}
