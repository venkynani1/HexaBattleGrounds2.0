import { useEffect, useMemo, useState } from 'react';
import type { Zone } from '../../shared/campus.ts';
import type { CampusView, PlayerView } from '../../shared/protocol.ts';
import { formatTime, useMatchNow } from '../lib/clock.ts';
import { Countdown, Sheet } from '../ui/common.tsx';
import { Icon } from '../ui/icons.tsx';
import { FloorMap } from '../ui/map.tsx';
import type { MapStation } from '../ui/map.tsx';
import { MarkButton } from './desk.tsx';
import { useStore } from './store.ts';

export function CampusMap({ view, campus }: { view: PlayerView; campus: CampusView }) {
  const { me, match, squad, pulse, drops } = view;
  const token = useStore((s) => s.token) ?? undefined;
  const now = useMatchNow();
  const zoneFloor = useMemo(() => new Map(campus.buildings.flatMap((b) => b.floors.flatMap((f) => f.zones.map((z) => [z.id, { floor: f, building: b, zone: z }] as const)))), [campus]);
  const floorOf = (stationId: string | null | undefined) => zoneFloor.get(campus.stations.find((s) => s.id === stationId)?.zoneId ?? '')?.floor.id;

  const [floorId, setFloorId] = useState(() => floorOf(me.presence?.stationId ?? squad.spawnId) ?? campus.buildings[0]?.floors[0]?.id ?? '');
  const [picked, setPicked] = useState<string | null>(null);
  // Follow the player to a new floor when they check in there.
  const here = floorOf(me.presence?.stationId);
  useEffect(() => { if (here) setFloorId(here); }, [here]);

  const building = campus.buildings.find((b) => b.floors.some((f) => f.id === floorId)) ?? campus.buildings[0];
  const floor = building?.floors.find((f) => f.id === floorId) ?? building?.floors[0];
  if (!building || !floor) return <p className="soft">This campus has no map yet.</p>;

  const states = new Map(view.stations.map((s) => [s.id, s]));
  const soonAt = match.nextRing?.warned ? match.nextRing.at : null;
  const zoneClass = (z: Zone) => {
    if (z.kind === 'restricted') return 'restricted';
    const s = view.zones[z.id];
    if (!s?.open) return 'closed';
    return soonAt !== null && s.closesAt === soonAt ? 'soon' : z.core && match.status === 'finale' ? 'core' : '';
  };
  const rivals = new Map(pulse && pulse.until > now ? pulse.zones.map((z) => [z.zoneId, z.count]) : []);
  const zoneNote = (z: Zone) => {
    if (z.kind === 'restricted') return 'No entry';
    const s = view.zones[z.id];
    if (!s?.open) return 'Closed';
    const notes = [];
    if (soonAt !== null && s.closesAt === soonAt) notes.push(`Closes in ${formatTime(soonAt - now)}`);
    if (rivals.has(z.id)) notes.push(`${rivals.get(z.id)} rival${rivals.get(z.id) === 1 ? '' : 's'}`);
    if (!z.combat) notes.push('No combat');
    return notes.join(' · ');
  };
  const spawning = match.status === 'deploy';
  const stations: MapStation[] = campus.stations.filter((s) => zoneFloor.get(s.zoneId)?.floor.id === floor.id).map((s) => {
    const state = states.get(s.id);
    return {
      id: s.id, label: s.label, position: s.position, open: state?.open ?? false, visited: state?.visited, drop: state?.drop,
      kind: me.presence?.stationId === s.id ? 'here' : spawning && squad.spawnId === s.id ? 'spawn' : s.core && match.status === 'finale' ? 'core' : 'plain',
      note: me.presence?.stationId === s.id ? 'you are here' : state?.open ? (state.visited ? 'visited' : '') : 'closed',
    };
  });
  const spawn = campus.stations.find((s) => s.id === squad.spawnId);
  const place = (stationId: string) => {
    const z = zoneFloor.get(campus.stations.find((s) => s.id === stationId)?.zoneId ?? '');
    return z ? `${z.building.name}, ${z.floor.name}` : '';
  };
  const deployed = squad.members.find((m) => m.id === me.id)?.deployed;
  const chosen = picked ? campus.stations.find((s) => s.id === picked) : undefined;
  const chosenState = picked ? states.get(picked) : undefined;

  return (
    <div className="stack">
      {spawning && spawn && (
        <section className="sign">
          <Icon name={deployed ? 'check' : 'map'} size={34} />
          <div><p>{deployed ? 'You are in position' : 'Walk to your spawn'}</p><h2>{spawn.label}</h2><p>{place(spawn.id)}</p></div>
        </section>
      )}
      {squad.marked && !spawning && states.get(squad.marked)?.open && (
        <button type="button" className="sign mark-sign role-scout" onClick={() => { const f = floorOf(squad.marked); if (f) setFloorId(f); setPicked(squad.marked); }}>
          <Icon name="scout" size={30} /><span><strong>Target: {campus.stations.find((s) => s.id === squad.marked)?.label}</strong><span className="small">{place(squad.marked)}</span></span>
        </button>
      )}
      {drops.filter((d) => !d.claimed).map((d) => (
        <button type="button" key={d.id} className="sign drop-sign" onClick={() => { const f = floorOf(d.stationId); if (f) setFloorId(f); setPicked(d.stationId); }}>
          <Icon name="drop" size={30} /><span><strong>Supply drop: {d.label}</strong><span className="small">{place(d.stationId)}. {d.left} left, gone in <Countdown to={d.until} /></span></span>
        </button>
      ))}
      <div className="plates" role="group" aria-label="Building">
        {campus.buildings.map((b) => (
          <button type="button" key={b.id} aria-pressed={b.id === building.id} onClick={() => setFloorId(b.floors[0]!.id)}><b>{b.code}</b>{b.name}</button>
        ))}
      </div>
      {building.floors.length > 1 && (
        <div className="switch" role="group" aria-label="Floor">
          {building.floors.map((f) => <button type="button" key={f.id} aria-pressed={f.id === floor.id} onClick={() => setFloorId(f.id)}>{f.name}</button>)}
        </div>
      )}
      <FloorMap floor={floor} token={token} zoneClass={zoneClass} zoneNote={zoneNote} stations={stations} onStation={setPicked} />
      {view.signals !== null && <p className="small">{view.signals === 0 ? 'No rivals are checked in here.' : `${view.signals} rival${view.signals === 1 ? ' is' : 's are'} checked in here.`}</p>}
      {campus.sample && <p className="small soft">Sample campus. Not a real place.</p>}

      {chosen && (
        <Sheet title={chosen.label} onClose={() => setPicked(null)}>
          <p>{place(chosen.id)}, {zoneFloor.get(chosen.zoneId)?.zone.name}.{' '}{chosenState?.open ? (zoneFloor.get(chosen.zoneId)?.zone.combat ? 'Combat is on here.' : 'No combat here.') : 'This station is closed.'}</p>
          {chosenState?.missions ? (
            chosenState.missions.length ? (
              <ul className="stack">{chosenState.missions.map((m) => <li key={m.title} className="row apart"><span>{m.title}</span><strong>{m.done ? 'Done' : `+${m.points}`}</strong></li>)}</ul>
            ) : <p className="soft">No missions here.</p>
          ) : <p className="soft">Nobody in your squad has been here yet. The Stalker can see what it holds.</p>}
          <MarkButton view={view} stationId={chosen.id} />
        </Sheet>
      )}
    </div>
  );
}
