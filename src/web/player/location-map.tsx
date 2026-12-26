import { useState } from 'react';
import type { PlayerView } from '../../shared/protocol.ts';
import { useMatchNow } from '../lib/clock.ts';
import { Icon } from '../ui/icons.tsx';
import { Markers } from '../ui/people.tsx';
import type { Marker } from '../ui/people.tsx';
import { ClueList } from './hunt.tsx';
import { Mates, Signs } from './map-hud.tsx';
import { MapStage } from './map-stage.tsx';
import { useStore } from './store.ts';

/** How far the map reaches from its middle, in metres. Fixed steps, so that it does not swim while people walk. */
const REACHES = [60, 100, 160, 250, 400, 650, 1000, 1600] as const;
/** Someone further away than this is not on the site, or their phone is wrong. They must not shrink everyone else. */
const FAR_M = 1600;
const RINGS = [10, 25, 50, 100, 200, 500] as const;

/** Only people and the safe circle, north up. There is no floor plan, and nothing on it gives a QR code away. */
export function LocationMap({ view }: { view: PlayerView }) {
  const { me, match, squad, circle, closing } = view;
  const people = useStore((s) => s.people);
  const now = useMatchNow();
  const [focus, setFocus] = useState<{ x: number; y: number; zoom?: number } | null>(null);

  const markers: Marker[] = [
    ...squad.members.flatMap((m) => (m.spot ? [{ ...m.spot, id: m.id, label: m.id === me.id ? 'You' : m.name, kind: m.id === me.id ? 'me' as const : 'mate' as const, role: m.role, down: m.hp <= 0 }] : [])),
    ...Object.values(people).flatMap((p) => (p.squadId !== squad.id && p.spot ? [{ ...p.spot, id: p.id, label: `S${p.squad}`, kind: 'rival' as const, down: p.down }] : [])),
  ];
  const middle = circle ?? { x: 0, y: 0 };
  const away = (p: { x: number; y: number }) => Math.max(Math.abs(p.x - middle.x), Math.abs(p.y - middle.y));
  const needed = Math.max(circle?.r ?? 0, ...markers.map(away).filter((d) => d < FAR_M)) * 1.08;
  const reach = REACHES.find((r) => r >= needed) ?? REACHES.at(-1)!;
  // The sheet is 1000 units across, and `k` units are one metre.
  const k = 500 / reach;
  const at = (p: { x: number; y: number }) => ({ x: 500 + (p.x - middle.x) * k, y: 500 + (p.y - middle.y) * k });

  const mine = markers.find((m) => m.kind === 'me');
  const lost = Object.values(people).filter((p) => p.id !== me.id && !p.spot && p.qr).sort((a, b) => b.qr!.at - a.qr!.at);
  const spots = new Map(view.stations.flatMap((s) => (s.spot ? [[s.id, { label: s.spot.label, place: s.spot.where }] as const] : [])));
  const soon = match.nextRing?.warned ?? false;
  return (
    <>
      <MapStage aspect={1} floorId={`${reach}`} focus={focus} maxZoom={16}>
        {(zoom) => {
          const ring = RINGS.find((m) => (m * k * zoom) / 1000 > 0.13) ?? 500;
          const count = Math.min(14, Math.ceil((reach * 2.2) / ring));
          return (
            <svg className="radar" viewBox="0 0 1000 1000" role="group" aria-label="Where everyone is">
              <g className="rings" style={{ '--thin': 2 / zoom } as React.CSSProperties}>
                <path d="M500-2000V3000M-2000 500H3000" />
                {Array.from({ length: count }, (_, i) => <circle key={i} cx="500" cy="500" r={(i + 1) * ring * k} />)}
                {Array.from({ length: count }, (_, i) => <text key={i} x={500 + 8 / zoom} y={500 - (i + 1) * ring * k - 6 / zoom} fontSize={26 / zoom}>{(i + 1) * ring} m</text>)}
              </g>
              {circle && (
                <g className="safe-circle" pointerEvents="none">
                  <path className="outside" fillRule="evenodd" d={`M-9000-9000H10000V10000H-9000zM${500 - circle.r * k} 500a${circle.r * k} ${circle.r * k} 0 1 0 ${2 * circle.r * k} 0a${circle.r * k} ${circle.r * k} 0 1 0 ${-2 * circle.r * k} 0z`} />
                  <circle className="edge" cx="500" cy="500" r={circle.r * k} style={{ strokeWidth: 7 / zoom }} />
                  {circle.next && circle.next.r < circle.r && <circle className={`next ${soon ? 'soon' : ''}`} cx="500" cy="500" r={circle.next.r * k} style={{ strokeWidth: (soon ? 5 : 3) / zoom }} />}
                </g>
              )}
              <Markers markers={markers.map((m) => ({ ...m, ...at(m) }))} now={now} unit={46 / zoom} />
            </svg>
          );
        }}
      </MapStage>

      <div className="map-hud">
        <div className="map-sides">
          <Mates view={view} />
          <div className="rail">
            <span className="north" role="img" aria-label="North is up"><i />N</span>
            {mine && <button type="button" className="find-me" onClick={() => setFocus({ ...at(mine), zoom: Math.max(1, reach / 60) })} aria-label="Go to my position"><Icon name="locate" size={24} /></button>}
            {focus && <button type="button" className="find-me" onClick={() => setFocus({ x: 500, y: 500, zoom: 1 })} aria-label="Show everyone"><Icon name="squad" size={24} /></button>}
          </div>
        </div>
        <Signs view={view} find={(id) => spots.get(id)}>
          {!mine && me.sharing && <p className="chip">Your phone has not found you yet. Step near a window, or scan a QR code.</p>}
          {!circle && match.status === 'live' && <p className="chip">The circle shows once the centre of the zone is known.</p>}
          {closing.length > 0 && <p className="chip closing">Closing next: QR {closing.join(', ')}</p>}
          {lost.length > 0 && <p className="chip lost">No position: {lost.slice(0, 5).map((p) => `${p.squadId === squad.id ? p.name : `S${p.squad}`} at QR ${p.qr!.number}`).join(', ')}{lost.length > 5 && `, and ${lost.length - 5} more`}</p>}
          {match.status !== 'deploy' && <ClueList view={view} />}
        </Signs>
      </div>
    </>
  );
}
