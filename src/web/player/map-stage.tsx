import { useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The map as a place to move around in: drag with one finger, pinch with two, or use the wheel. The floor starts out
 * filling the part of the screen that the controls leave free.
 */
export function MapStage({ aspect, focus, floorId, maxZoom = 5, children }: {
  aspect: number; maxZoom?: number;
  /** The view starts over when this changes. */
  floorId: string;
  /** Where to look, in map units from 0 to 1000. A new object moves the view there. */
  focus: { x: number; y: number; zoom?: number } | null;
  children: (zoom: number) => ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 390, h: 700 });
  const [look, setLook] = useState({ x: 500, y: 500, zoom: 1 });
  const fingers = useRef(new Map<number, { x: number; y: number }>());

  useLayoutEffect(() => {
    const node = stage.current!;
    const watch = new ResizeObserver(() => setSize({ w: node.clientWidth, h: node.clientHeight }));
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => setLook({ x: 500, y: 500, zoom: 1 }), [floorId]);
  useLayoutEffect(() => { if (focus) setLook((l) => ({ x: focus.x, y: focus.y, zoom: focus.zoom ?? Math.max(l.zoom, 2) })); }, [focus]);

  // Room for the bars above and below. Between them the whole floor fits at a zoom of 1.
  const top = 128;
  const free = Math.max(200, size.h - top - 250);
  const width = Math.min(size.w - 20, free * aspect);
  const height = width / aspect;
  const place = (l: typeof look) => ({ left: size.w / 2 - (l.x / 1000) * width * l.zoom, top: top + free / 2 - (l.y / 1000) * height * l.zoom });
  const at = place(look);
  const move = (l: typeof look) => setLook({ zoom: clamp(l.zoom, 1, maxZoom), x: clamp(l.x, 0, 1000), y: clamp(l.y, 0, 1000) });
  /** Zooms around one spot on the screen, so that it stays under the finger. */
  const zoomAt = (l: typeof look, factor: number, px: number, py: number) => {
    const zoom = clamp(l.zoom * factor, 1, maxZoom);
    const p = place(l);
    const mx = (px - p.left) / (width * l.zoom);
    const my = (py - p.top) / (height * l.zoom);
    return { zoom, x: (mx - (px - size.w / 2) / (width * zoom)) * 1000, y: (my - (py - top - free / 2) / (height * zoom)) * 1000 };
  };
  const onMove = (e: PointerEvent) => {
    const old = fingers.current.get(e.pointerId);
    if (!old) return;
    const now = { x: e.clientX, y: e.clientY };
    let next = { ...look, x: look.x - ((now.x - old.x) / (width * look.zoom)) * (1000 / fingers.current.size), y: look.y - ((now.y - old.y) / (height * look.zoom)) * (1000 / fingers.current.size) };
    const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const box = stage.current!.getBoundingClientRect();
      const factor = Math.hypot(now.x - other.x, now.y - other.y) / Math.max(1, Math.hypot(old.x - other.x, old.y - other.y));
      next = zoomAt(next, factor, (now.x + other.x) / 2 - box.left, (now.y + other.y) / 2 - box.top);
    }
    fingers.current.set(e.pointerId, now);
    move(next);
  };
  const lift = (e: PointerEvent) => { fingers.current.delete(e.pointerId); };
  return (
    <div ref={stage} className="map-stage" onPointerDown={(e) => { if (fingers.current.size < 2) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); }}
      onPointerMove={onMove} onPointerUp={lift} onPointerCancel={lift} onPointerLeave={lift}
      onWheel={(e) => { const box = stage.current!.getBoundingClientRect(); move(zoomAt(look, e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - box.left, e.clientY - box.top)); }}>
      <div className="map-sheet" style={{ width: width * look.zoom, height: height * look.zoom, transform: `translate(${at.left}px, ${at.top}px)` }}>{children(look.zoom)}</div>
    </div>
  );
}
