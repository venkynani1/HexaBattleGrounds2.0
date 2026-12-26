import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { FireResult, PlayerView } from '../../shared/protocol.ts';
import { coverMapper } from '../lib/camera.ts';
import { matchNow, useMatchNow } from '../lib/clock.ts';
import { feedback } from '../lib/feedback.ts';
import { useCodeCamera } from '../lib/use-camera.ts';
import { Button, Countdown, Meter } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { send, useStore } from './store.ts';

/** How long a badge stays locked after the camera last saw it: a blurred moment while someone breathes or turns. */
const LOCK_MS = 900;
/** How far from the centre a badge may be to be caught, and to be kept, as a share of the screen's short side. */
const CATCH = 0.24;
const KEEP = 0.36;

interface Lock { text: string; at: number }
interface Effect { id: number; kind: 'hit' | 'miss' | 'down'; text: string }
const isBadge = (text: string) => text.startsWith('OSL1:') || text.startsWith('OST1:');

/**
 * The sight. The camera finds target badges, and the sight locks when one is centred. Pressing fire sends
 * that badge to the server, which decides everything else. The effects show the server's answer and never guess it.
 */
export function Shooter({ view, onClose }: { view: PlayerView; onClose: () => void }) {
  const { me, match, clock } = view;
  const online = useStore((s) => s.online);
  const video = useRef<HTMLVideoElement>(null);
  const outline = useRef<SVGPolygonElement>(null);
  const lock = useRef<Lock | null>(null);
  const [locked, setLocked] = useState(false);
  const [effect, setEffect] = useState<Effect | null>(null);
  const [kick, setKick] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [zoom, setZoom] = useState<{ max: number; now: number } | null>(null);
  const firing = useRef(false);
  const now = useMatchNow();
  const reloading = me.reloadUntil > now;
  const cycling = me.nextShotAt > now;
  const hurtAt = useStore((s) => s.hurtAt);
  const [openedAt] = useState(() => Date.now());

  /** Nothing that was aimed at before a pause, a lost connection or a hidden page may be hit after it. */
  const release = useCallback(() => {
    lock.current = null;
    setLocked(false);
    outline.current?.setAttribute('points', '');
  }, []);
  const stopped = clock.paused || !online || me.hp <= 0;
  const live = useRef(!stopped);
  useEffect(() => { live.current = !stopped; if (stopped) release(); }, [stopped, release]);

  const { problem, track, retry, flip } = useCodeCamera(video, { codes: (codes, node) => {
    if (!live.current) return;
    const toScreen = coverMapper(node);
    const box = node.getBoundingClientRect();
    const side = Math.min(box.width, box.height);
    const at = performance.now();
    const badges = codes.filter((c) => isBadge(c.text)).map((c) => { const p = toScreen(c.centre); return { c, off: Math.hypot(p.x - box.width / 2, p.y - box.height * 0.42) }; }).sort((a, b) => a.off - b.off);
    // A badge that is locked stays the target while it is near enough, even if another one drifts past the centre.
    const held = lock.current && at - lock.current.at < LOCK_MS ? badges.find((b) => b.c.text === lock.current!.text && b.off <= side * KEEP) : undefined;
    const aim = held ?? badges.find((b) => b.off <= side * CATCH);
    if (aim) lock.current = { text: aim.c.text, at };
    const show = aim ?? badges[0];
    setLocked(lock.current !== null && at - lock.current.at < LOCK_MS);
    // Drawn straight to the page, because this runs many times a second.
    outline.current?.setAttribute('points', show ? show.c.corners.map((p) => { const q = toScreen(p); return `${q.x},${q.y}`; }).join(' ') : '');
    outline.current?.classList.toggle('on', Boolean(aim));
  }, stop: release, open: (opened) => {
    const can = opened?.getCapabilities?.() as { zoom?: { max: number } } | undefined;
    setZoom(can?.zoom && can.zoom.max >= 2 ? { max: Math.min(can.zoom.max, 4), now: 1 } : null);
  } });

  useEffect(() => {
    if (!effect) return undefined;
    const timer = setTimeout(() => setEffect(null), 1_600);
    return () => clearTimeout(timer);
  }, [effect]);

  const quietUntil = me.presence?.quietUntil ?? null;
  const reason = !online ? 'No connection. Shots do not count now'
    : clock.paused ? 'The match is paused'
      : me.noTarget ? 'You have shooting switched off under Squad'
        : !me.presence ? 'Check in at a station first'
          : quietUntil !== null ? <>No shooting here for <Countdown to={quietUntil} /></>
            : me.presence.full ? 'Too crowded here for shooting'
              : !me.presence.combat ? 'No shooting at this station' : null;
  const canFire = reason === null && !reloading;

  const fire = async () => {
    if (firing.current || !canFire || matchNow() < me.nextShotAt) return;
    if (me.ammo === 0) { feedback('empty'); return; }
    firing.current = true;
    setWaiting(true);
    const target = lock.current && performance.now() - lock.current.at < LOCK_MS ? lock.current.text : undefined;
    setKick((k) => k + 1);
    feedback('fire');
    const result = await send<FireResult>({ type: 'fire', badge: target, at: matchNow() });
    firing.current = false;
    setWaiting(false);
    if (!result) return;
    if (result.hit) {
      feedback('hit');
      setEffect({ id: Date.now(), kind: result.knockedOut ? 'down' : 'hit', text: result.knockedOut ? `${result.targetName} is down` : result.damage ? `−${result.damage}  ${result.targetName}` : 'Shield hit' });
    } else {
      feedback('miss');
      setEffect({ id: Date.now(), kind: 'miss', text: result.reason });
    }
  };
  const changeZoom = async () => {
    if (!zoom) return;
    const next = zoom.now >= zoom.max ? 1 : zoom.now + 1;
    try {
      await track.current?.applyConstraints({ advanced: [{ zoom: next } as MediaTrackConstraintSet] });
      setZoom({ ...zoom, now: next });
    } catch { setZoom(null); }
  };

  const state = reason ?? (reloading ? 'Reloading' : me.ammo === 0 ? 'Empty. Reload' : waiting ? 'Checking the shot' : locked ? 'Target locked' : 'Centre a target badge');
  const reloadMs = match.config.reloadSec * 1000;
  const cycleMs = match.config.fireCooldownSec * 1000;
  return (
    <div className="camera shooter" role="dialog" aria-modal="true" aria-label="Gunner sight">
      <video ref={video} playsInline muted autoPlay />
      <svg className="overlay" aria-hidden="true"><polygon ref={outline} /></svg>
      <div className={`reticle ${locked ? 'locked' : ''}`} aria-hidden="true">
        <svg viewBox="-100 -100 200 200">
          <g className="under"><path d="M-92-52v-40h40M52-92h40v40M92 52v40H52M-52 92h-40V52" /><path d="M0-34v18M0 16v18M-34 0h18M16 0h18" /></g>
          <path d="M-92-52v-40h40M52-92h40v40M92 52v40H52M-52 92h-40V52" />
          <path d="M0-34v18M0 16v18M-34 0h18M16 0h18" />
          <circle r="3.500" />
        </svg>
      </div>
      {hurtAt > openedAt && <div key={`h${hurtAt}`} className="hurt"><span>You were hit</span></div>}
      {effect && <p key={effect.id} className={`impact ${effect.kind}`} role="status">{effect.text}</p>}
      {kick > 0 && <div key={kick} className="bolt" aria-hidden="true" />}
      <header>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Lower the weapon"><Icon name="back" size={26} /></button>
        <div className="grow stack tight">
          <div className="row apart"><strong className="tabular">{me.hp} HP</strong><span className="small">{me.presence?.label ?? 'Not checked in'}</span></div>
          <Meter value={me.hp} max={match.config.maxHp} label="Health" tone={me.hp <= 25 ? 'low' : me.hp <= 50 ? 'mid' : ''} />
        </div>
        {flip && <button type="button" className="icon-button zoom" onClick={flip} aria-label="Use the other camera"><Icon name="flip" size={24} /></button>}
        {zoom && <button type="button" className="icon-button zoom" onClick={() => void changeZoom()} aria-label={`Zoom, now ${zoom.now} times`}>{zoom.now}×</button>}
      </header>
      <Weapon key={`w${kick}`} kicking={kick > 0} reloading={reloading} />
      <footer>
        {problem && <div className="stack"><p className="error" role="alert">{problem}</p><Button onClick={retry}>Try the camera again</Button></div>}
        <p className={`sight-state ${locked && canFire ? 'on' : ''}`} role="status">{state}</p>
        <div className="trigger-row">
          <div className="magazine" role="img" aria-label={`${me.ammo} of ${match.config.ammo} rounds`}>
            <strong className="tabular">{me.ammo}</strong>
            <span aria-hidden="true">{Array.from({ length: match.config.ammo }, (_, i) => <i key={i} className={i < me.ammo ? 'full' : ''} />)}</span>
          </div>
          <button type="button" className="trigger" style={{ '--cool': `${reloading ? Math.min(1, (me.reloadUntil - now) / reloadMs) * 360 : cycling ? Math.min(1, (me.nextShotAt - now) / cycleMs) * 360 : 0}deg` } as CSSProperties} onClick={() => void fire()} disabled={!canFire || cycling || waiting} aria-label="Fire">
            <Icon name="aim" size={46} />
          </button>
          <Button className="reload" disabled={reloading || !online || clock.paused || me.ammo === match.config.ammo} onClick={async () => { if (await send({ type: 'reload' })) feedback('reload'); }}>{reloading ? <Countdown to={me.reloadUntil} /> : 'Reload'}</Button>
        </div>
      </footer>
    </div>
  );
}

/** The pulse tagger: an original design, somewhere between a label printer and a stapler. */
function Weapon({ kicking, reloading }: { kicking: boolean; reloading: boolean }) {
  return (
    <svg className={`weapon ${kicking ? 'kick' : ''} ${reloading ? 'reloading' : ''}`} viewBox="0 0 300 220" aria-hidden="true">
      <path d="M96 220 118 92l58-18 74 26 30 120z" fill="#22282d" />
      <path d="M118 92 88 66l54-20 34 28z" fill="#39434b" />
      <path d="m88 66-6 20 36 26v-20z" fill="#181c1f" />
      <path d="m82 70 10-3 0 14-10 4z" fill="#ffc729" className="muzzle" />
      <path d="m142 46 20-8 40 34-26 2z" fill="#2c343a" />
      <path d="M176 74 250 100l8 30-84-26z" fill="#ffc729" />
      <path d="m186 86 52 18 2 8-54-18z" fill="#14171a" />
      <path className="cell" d="m150 128 44 14 8 60-50-10z" fill="#4fd08b" />
      <path d="m158 140 28 9 1 9-28-9zM161 160l28 9 1 9-28-9z" fill="#14171a" opacity=".55" />
      <path d="M118 92 96 220h22l20-120z" fill="#0f1214" />
    </svg>
  );
}
