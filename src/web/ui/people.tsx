import type { Floor } from '../../shared/campus.ts';
import type { CircleView, PlaceView } from '../../shared/protocol.ts';

export interface MapPerson { id: string; label: string; kind: 'me' | 'mate' | 'rival'; role?: string; down: boolean; place: PlaceView }

/** After this long without news, a marker fades: the person has probably moved on. */
const OLD_MS = 120_000;

export function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 15 ? 'now' : s < 60 ? `${Math.floor(s / 10) * 10} s ago` : `${Math.floor(s / 60)} min ago`;
}

/** Everything the zone does to one map: the safe circle now, and the one it shrinks to next. */
export function ZoneCircle({ floor, circle, soon }: { floor: Floor; circle: CircleView | null; soon: boolean }) {
  if (!circle || circle.floorId !== floor.id) return null;
  const width = 1000 * floor.aspect;
  const cx = circle.x * floor.aspect;
  const { y, r, next } = circle;
  return (
    <g className="safe-circle" pointerEvents="none">
      <path className="outside" fillRule="evenodd" d={`M0 0H${width}V1000H0zM${cx - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`} />
      <circle className="edge" cx={cx} cy={y} r={r} />
      {next && next.r < r && <circle className={`next ${soon ? 'soon' : ''}`} cx={cx} cy={y} r={next.r} />}
    </g>
  );
}

/** Someone on a map, in the units of its drawing. */
export interface Marker { id: string; label: string; kind: 'me' | 'mate' | 'rival'; role?: string; down: boolean; x: number; y: number; at: number }

const ORDER = { rival: 0, mate: 1, me: 2 };
export function Markers({ markers, now, unit }: { markers: Marker[]; now: number; unit: number }) {
  // People at the same QR code share its exact spot, so they stand around it.
  const crowd = new Map<string, number>();
  return (
    <g pointerEvents="none">
      {markers.toSorted((a, b) => ORDER[a.kind] - ORDER[b.kind]).map((p) => {
        const age = now - p.at;
        const spot = `${p.x} ${p.y}`;
        const nth = crowd.get(spot) ?? 0;
        crowd.set(spot, nth + 1);
        const turn = nth * 2.1 - Math.PI / 2;
        const aside = nth && p.kind !== 'me' ? unit * 2.2 : 0;
        return (
          <g key={p.id} className={`person ${p.kind} ${p.role ? `role-${p.role}` : ''} ${p.down ? 'down' : ''} ${age > OLD_MS ? 'old' : ''}`}
            style={{ transform: `translate(${p.x + Math.cos(turn) * aside}px, ${p.y + Math.sin(turn) * aside}px) scale(${unit / 20})` }} role="img" aria-label={`${p.label}, ${ageText(age)}`}>
            {p.kind === 'me' && <circle className="ping" r="13" />}
            {p.kind === 'rival' ? <path className="dot" d="M0 9-11-10h22z" /> : <circle className="dot" r={p.kind === 'me' ? 11 : 9} />}
            <text y="25" fontSize="14" textAnchor="middle">{p.label}{p.kind !== 'me' && age >= 15_000 && ` ${ageText(age).replace(' ago', '').replace(' min', 'm').replace(' s', 's')}`}</text>
          </g>
        );
      })}
    </g>
  );
}

export function People({ floor, people, now }: { floor: Floor; people: MapPerson[]; now: number }) {
  const here = people.filter((p) => p.place.floorId === floor.id);
  return <Markers markers={here.map(({ place, ...p }) => ({ ...p, x: place.x * floor.aspect, y: place.y, at: place.at }))} now={now} unit={Math.max(1000 * floor.aspect, 700) / 28} />;
}
