import { useEffect, useMemo, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import QRCode from 'qrcode';
import { formatTime, useMatchNow } from '../lib/clock.ts';
import { Icon } from './icons.tsx';

/** A button that shows it is busy, and cannot be pressed twice while its action runs. */
export function Button({ onClick, kind = 'plain', busy, className = '', children, ...rest }:
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & { onClick?: () => unknown; kind?: 'plain' | 'main' | 'danger' | 'quiet'; busy?: boolean }) {
  const [working, setWorking] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const press = async () => {
    const result = onClick?.();
    if (!(result instanceof Promise)) return;
    setWorking(true);
    try { await result; } finally { if (alive.current) setWorking(false); }
  };
  return (
    <button type="button" {...rest} className={`button ${kind} ${className}`} aria-busy={working || busy || undefined} disabled={rest.disabled || working || busy} onClick={onClick && (() => void press())}>
      {children}
    </button>
  );
}

export function Countdown({ to, done = '0:00' }: { to: number; done?: string }) {
  const left = to - useMatchNow();
  return <span className="tabular">{left > 0 ? formatTime(left) : done}</span>;
}

/** True once the given match time has passed. */
export const usePassed = (at: number): boolean => useMatchNow() >= at;

export function Qr({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    let d = '';
    for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return { size: modules.size, path: d };
  }, [text]);
  // Four empty modules around the code are part of the QR standard. Readers need them.
  return (
    <svg className="qr" viewBox={`-4 -4 ${size + 8} ${size + 8}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x="-4" y="-4" width={size + 8} height={size + 8} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** A panel over the page. The native dialog element handles focus, Escape and screen readers. */
export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className={`sheet ${wide ? 'wide' : ''}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet-body">
        <header className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Meter({ value, max, tone, label }: { value: number; max: number; tone?: string; label: string }) {
  return (
    <div className={`meter ${tone ?? ''}`} role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <div style={{ transform: `scaleX(${Math.max(0, Math.min(1, value / max))})` }} />
    </div>
  );
}
