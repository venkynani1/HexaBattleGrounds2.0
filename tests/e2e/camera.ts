import type { Page } from '@playwright/test';
import QRCode from 'qrcode';

/**
 * Stands in for a phone's rear camera: a live video stream of a drawn scene. The app opens it, plays it and decodes
 * real frames with the real decoder. Only the lens is missing, so this proves the software and not optics or light.
 */
export async function fakeCamera(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let modules: boolean[][] | null = null;
    let size = 360;
    let offset = 0;
    Object.assign(window, { showQr: (m: boolean[][] | null, s: number, dx: number) => { modules = m; size = s; offset = dx; } });
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1280;
    const c = canvas.getContext('2d')!;
    let frame = 0;
    setInterval(() => {
      const g = c.createLinearGradient(0, 0, 720, 1280);
      g.addColorStop(0, '#8b9aa3'); g.addColorStop(0.55, '#5d6a72'); g.addColorStop(1, '#3a4248');
      c.fillStyle = g;
      c.fillRect(0, 0, 720, 1280);
      c.fillStyle = `rgb(255 255 255 / ${0.05 + (frame++ % 2) * 0.01})`;
      c.fillRect(60, 200, 180, 700);
      if (!modules) return;
      const n = modules.length;
      const unit = size / (n + 8);
      const x = 360 - size / 2 + offset;
      const y = 600 - size / 2;
      c.fillStyle = '#fff';
      c.fillRect(x, y, size, size);
      c.fillStyle = '#000';
      modules.forEach((row, r) => row.forEach((on, k) => { if (on) c.fillRect(x + (k + 4) * unit, y + (r + 4) * unit, unit + 0.5, unit + 0.5); }));
    }, 50);
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(20);
  });
}

export async function pointAt(page: Page, text: string | null, size = 360, dx = 0): Promise<void> {
  let modules: boolean[][] | null = null;
  if (text) {
    const qr = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
    modules = Array.from({ length: qr.size }, (_, y) => Array.from({ length: qr.size }, (_, x) => Boolean(qr.get(y, x))));
  }
  await page.evaluate(([m, s, d]) => (window as unknown as { showQr: (m: unknown, s: number, d: number) => void }).showQr(m, s as number, d as number), [modules, size, dx] as const);
}

/** Shows the camera a QR code exactly as another phone has drawn it. */
export async function showModules(page: Page, path: string): Promise<void> {
  const dots = [...path.matchAll(/M(\d+) (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  const size = Math.max(...dots.map(([x]) => x)) + 1;
  const modules = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  for (const [x, y] of dots) modules[y]![x] = true;
  await page.evaluate((m) => (window as unknown as { showQr: (m: unknown, s: number, d: number) => void }).showQr(m, 330, 0), modules);
}
