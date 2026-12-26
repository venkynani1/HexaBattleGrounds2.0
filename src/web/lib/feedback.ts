/* Sounds are made from scratch with Web Audio, so there are no audio files to license or download. */

let context: AudioContext | undefined;
let muted = localStorage.getItem('os.muted') === '1';

let still = localStorage.getItem('os.still') === '1';
let calm = localStorage.getItem('os.calm') === '1';

export const isMuted = (): boolean => muted;
export const isStill = (): boolean => still;
export function setStill(value: boolean): void { still = value; localStorage.setItem('os.still', value ? '1' : '0'); }
/** Fewer flashes and no shaking, on top of what the phone's own setting for reduced motion does. */
export const isCalm = (): boolean => calm;
export function setCalm(value: boolean): void {
  calm = value;
  localStorage.setItem('os.calm', value ? '1' : '0');
  document.documentElement.toggleAttribute('data-calm', value);
}
document.documentElement.toggleAttribute('data-calm', calm);

export function setMuted(value: boolean): void {
  muted = value;
  localStorage.setItem('os.muted', value ? '1' : '0');
}
/** Phones only allow sound after a tap, so this runs on the first one. */
export function unlockSound(): void {
  context ??= new AudioContext();
  if (context.state === 'suspended') void context.resume();
}

function tone(from: number, to: number, length: number, type: OscillatorType, volume: number, delay = 0): void {
  if (!context) return;
  const at = context.currentTime + delay;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(from, at);
  oscillator.frequency.exponentialRampToValueAtTime(to, at + length);
  gain.gain.setValueAtTime(volume, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(at);
  oscillator.stop(at + length);
}

const SOUNDS = {
  fire: () => { tone(1500, 140, 0.18, 'sawtooth', 0.16); tone(300, 60, 0.12, 'square', 0.1); },
  hit: () => { tone(880, 1320, 0.09, 'triangle', 0.3); tone(1320, 1760, 0.12, 'triangle', 0.25, 0.08); },
  miss: () => tone(220, 160, 0.14, 'sine', 0.2),
  empty: () => tone(180, 170, 0.05, 'square', 0.12),
  reload: () => { tone(420, 380, 0.05, 'square', 0.1); tone(560, 620, 0.07, 'square', 0.1, 0.22); },
  hurt: () => tone(200, 70, 0.32, 'sawtooth', 0.25),
  good: () => { tone(523, 523, 0.1, 'triangle', 0.25); tone(784, 784, 0.18, 'triangle', 0.25, 0.1); },
  tap: () => tone(660, 760, 0.04, 'triangle', 0.12),
  beat: () => tone(330, 180, 0.16, 'sine', 0.4),
  win: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, f, i === 3 ? 0.4 : 0.1, 'square', 0.13, i * 0.09)); },
  fail: () => { tone(300, 120, 0.25, 'sawtooth', 0.2); tone(150, 60, 0.35, 'square', 0.14, 0.12); },
  alert: () => { for (let i = 0; i < 3; i++) tone(740, 740, 0.14, 'square', 0.14, i * 0.22); },
};
const BUZZ: Partial<Record<keyof typeof SOUNDS, number | number[]>> = { fire: 25, hit: [20, 30, 40], hurt: [80, 40, 80], good: 30, tap: 8, beat: 60, win: [40, 40, 40, 40, 120], fail: [120, 60, 120], alert: [120, 80, 120, 80, 120] };

export function feedback(kind: keyof typeof SOUNDS): void {
  // iPhones have no web vibration, so the sound and the screen always carry the message too.
  if (!still) navigator.vibrate?.(BUZZ[kind] ?? 0);
  if (!muted) SOUNDS[kind]();
}
