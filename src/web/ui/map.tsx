import { useEffect, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { centroid } from '../../shared/campus.ts';
import type { Floor, Point, Zone } from '../../shared/campus.ts';
import { loadPlan } from '../lib/api.ts';

export interface MapStation {
  id: string; label: string; position: Point; open: boolean;
  kind: 'plain' | 'spawn' | 'core' | 'here' | 'selected'; visited?: boolean; drop?: boolean; note?: string;
  /** Shown in place of the label on a crowded floor. */
  short?: string;
}

/** From here on, a floor has too many places to write everything about each of them. */
const CROWDED = 12;
/** Average width of a letter in the display font, as a share of its size. */
const LETTER = 0.46;

/** Breaks a name over two lines when that lets it be written larger inside its zone. */
function fitName(name: string, width: number, height: number, largest: number): { lines: string[]; size: number } {
  const words = name.split(' ');
  const size = (lines: string[]) => Math.min(largest, height / lines.length, (width * 0.94) / (Math.max(...lines.map((l) => l.length)) * LETTER));
  return words
    .map((_, i) => (i ? [words.slice(0, i).join(' '), words.slice(i).join(' ')] : [name]))
    .map((lines) => ({ lines, size: size(lines) }))
    .reduce((best, x) => (x.size > best.size * 1.15 ? x : best));
}

const plans = new Map<string, Promise<string>>();
export const forgetPlan = (floorId: string): void => { plans.delete(floorId); };

function usePlan(floor: Floor, token?: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setUrl(null);
    if (!floor.hasPlan) return undefined;
    let plan = plans.get(floor.id);
    if (!plan) {
      plan = loadPlan(floor.id, token);
      plans.set(floor.id, plan);
      plan.catch(() => plans.delete(floor.id));
    }
    plan.then((u) => { if (current) setUrl(u); }, () => undefined);
    return () => { current = false; };
  }, [floor.id, floor.hasPlan, token]);
  return url;
}

/**
 * One floor, drawn 1000 units high. Stored positions run from 0 to 1000 on both axes, so only x is stretched to the
 * floor's real proportions, and circles and text stay undistorted.
 */
export function FloorMap({ floor, token, zoneClass, zoneNote, stations, onStation, onZone, children, svgProps, zoom = 1 }: {
  /** How far the map is magnified. Labels and pins stay the same size on the screen. */
  zoom?: number;
  floor: Floor; token?: string;
  zoneClass: (zone: Zone) => string; zoneNote?: (zone: Zone) => string;
  stations: MapStation[]; onStation?: (id: string) => void; onZone?: (id: string) => void; children?: ReactNode;
  svgProps?: { ref?: React.Ref<SVGSVGElement>; onPointerDown?: (e: ReactPointerEvent<SVGSVGElement>) => void; onPointerMove?: (e: ReactPointerEvent<SVGSVGElement>) => void; onPointerUp?: (e: ReactPointerEvent<SVGSVGElement>) => void; className?: string };
}) {
  const plan = usePlan(floor, token);
  const width = 1000 * floor.aspect;
  // Labels keep about the same size on a phone, whether the floor is wide or tall.
  const unit = Math.max(width, 700) / 28 / zoom;
  const x = (p: Point) => p.x * floor.aspect;
  const crowded = floor.zones.length > CROWDED;
  const { className = '', ...handlers } = svgProps ?? {};
  return (
    <svg {...handlers} className={`floor ${className}`} viewBox={`0 0 ${width} 1000`} style={{ aspectRatio: String(floor.aspect) }} role="group" aria-label={`Map of ${floor.name}`}>
      <defs>
        <pattern id="hatch-no" width="26" height="26" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="13" height="26" /></pattern>
        <pattern id="hatch-closed" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="5" height="18" /></pattern>
      </defs>
      <rect className="floor-base" width={width} height="1000" />
      {plan && <image href={plan} width={width} height="1000" preserveAspectRatio="none" />}
      {floor.zones.map((zone) => {
        const c = centroid(zone.polygon);
        const top = Math.min(...zone.polygon.map((p) => p.y));
        const bottom = Math.max(...zone.polygon.map((p) => p.y));
        const name = fitName(zone.name, Math.max(...zone.polygon.map(x)) - Math.min(...zone.polygon.map(x)), (bottom - top) * (crowded ? 0.52 : 0.8), unit * 1.15);
        return (
          <g key={zone.id} className={`zone ${zoneClass(zone)}`} onPointerDown={onZone && ((e) => { e.stopPropagation(); onZone(zone.id); })}>
            <polygon points={zone.polygon.map((p) => `${x(p)},${p.y}`).join(' ')} />
            {/* Too small to read until the player zooms in. */}
            {name.size > unit * 0.42 && <text fontSize={name.size} textAnchor="middle">{name.lines.map((line, i) => <tspan key={line} x={x(c)} y={top + (crowded ? 0 : unit * 0.35) + name.size * (i + 1)}>{line}</tspan>)}</text>}
            {!crowded && zoneNote?.(zone) && <text className="zone-note" x={x(c)} y={bottom - unit * 0.6} fontSize={unit * 0.9} textAnchor="middle">{zoneNote(zone)}</text>}
          </g>
        );
      })}
      {stations.map((s) => (
        <g
          key={s.id} className={`station ${s.kind} ${s.open ? '' : 'closed'} ${s.visited ? 'visited' : ''}`} transform={`translate(${x(s.position)} ${s.position.y}) scale(${(unit / 20) * (crowded ? 0.62 : 1)})`}
          role={onStation ? 'button' : undefined} tabIndex={onStation ? 0 : undefined} aria-label={`${s.label}${s.note ? `, ${s.note}` : ''}`}
          onPointerDown={onStation && ((e) => { e.stopPropagation(); onStation(s.id); })}
          onKeyDown={onStation && ((e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onStation(s.id); } })}
        >
          <circle className="touch" r="34" />
          {s.kind === 'here' && <circle className="ping" r="22" />}
          <path className="pin" d="M0-19 19 0 0 19-19 0z" />
          {s.visited && <path className="tick" d="m-8 0 5 6 11-11" />}
          {s.drop && <g transform="translate(17 -17)"><circle className="drop" r="11" /><text className="drop-star" y="6" fontSize="18" textAnchor="middle">★</text></g>}
          <text className="pin-label" {...(crowded ? { x: 24, y: 8, fontSize: 24 } : { y: 38, fontSize: 18, textAnchor: 'middle' as const })}>{crowded ? (s.short ?? (floor.zones.some((z) => z.name === s.label) ? '' : s.label)) : s.label}</text>
        </g>
      ))}
      {children}
    </svg>
  );
}
