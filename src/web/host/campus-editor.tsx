import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { campusProblems, inPlay, pointInPolygon, RESTRICTIONS, stationNumbers } from '../../shared/campus.ts';
import type { Campus, Floor, Point, Zone } from '../../shared/campus.ts';
import { fitMap } from '../../shared/geo.ts';
import { Button } from '../ui/common.tsx';
import { FloorMap } from '../ui/map.tsx';
import { CampusLibrary, DraftBar, Review } from './campus-library.tsx';
import { makeId, useCampus } from './campus-store.ts';
import { ConfirmButton } from './confirm.tsx';
import { useHost } from './store.ts';

type Tool = 'select' | 'box' | 'outline' | 'station';
type Picked = { kind: 'zone' | 'station'; id: string } | null;
const TOOLS: { id: Tool; name: string; help: string }[] = [
  { id: 'select', name: 'Select', help: 'Click a zone or station to edit it. Drag stations and corner handles to move them.' },
  { id: 'box', name: 'Rectangle zone', help: 'Drag across the plan to draw a zone.' },
  { id: 'outline', name: 'Outline zone', help: 'Click each corner. Click the first corner again to finish.' },
  { id: 'station', name: 'Station', help: 'Click inside a zone to place a QR station.' },
];
const RESTRICTION_NAMES: Record<(typeof RESTRICTIONS)[number], string> = { office: 'Work area', stairs: 'Stairs', lift: 'Lift', exit: 'Exit', parking: 'Parking', road: 'Road', construction: 'Construction', other: 'Out of play' };
/** An empty field means that the rule of the match counts. */
const people = (text: string): number | undefined => (text === '' ? undefined : Math.max(1, Math.min(2000, Math.round(Number(text)))));
const clamp = (n: number) => Math.round(Math.max(0, Math.min(1000, n)));
const newZone = (n: number, polygon: Point[]): Zone => ({ id: makeId('z'), name: `Zone ${n}`, kind: 'play', polygon, combat: true, spawn: false, core: false, closesAtRing: 0 });
const eachZone = (c: Campus) => c.buildings.flatMap((b) => b.floors.flatMap((f) => f.zones));
const removeStations = (c: Campus, gone: Set<string>) => {
  c.checkpoints = c.checkpoints.filter((s) => !gone.has(s.id));
  c.missions = c.missions.filter((m) => !gone.has(m.checkpointId));
  for (const m of c.missions) m.route = m.route.filter((r) => !gone.has(r));
};
/** Deleting a zone, floor or building takes its stations with it, and their missions too. */
const tidy = (c: Campus) => {
  const zones = new Set(eachZone(c).map((z) => z.id));
  removeStations(c, new Set(c.checkpoints.filter((s) => !zones.has(s.zoneId)).map((s) => s.id)));
};

export function CampusEditor() {
  const { campus, dirty, draftId, moved, edit, save, load, loadSample, openFile, saveFile } = useCampus();
  const [library, setLibrary] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const rings = useHost((s) => s.view?.match.config.ringPercents.length ?? 2);
  const running = useHost((s) => s.view && s.view.match.status !== 'lobby' && s.view.match.status !== 'ended');
  const [floorId, setFloorId] = useState('');
  const [tool, setTool] = useState<Tool>('select');
  const [picked, setPicked] = useState<Picked>(null);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!campus) return <p>Loading the campus…</p>;
  const floors = campus.buildings.flatMap((b) => b.floors.map((f) => ({ building: b, floor: f })));
  // A floor gets another id when a draft gives it another picture. It is still the one that was open.
  const openId = moved?.from === floorId ? moved.to : floorId;
  const current = floors.find((x) => x.floor.id === openId) ?? floors[0];
  const problems = campusProblems(campus, rings);

  const addBuilding = () => {
    const floor: Floor = { id: makeId('f'), name: 'Ground floor', aspect: 1.5, hasPlan: false, zones: [] };
    const used = new Set(campus.buildings.map((b) => b.code));
    const code = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.has(l)) ?? 'X';
    edit((d) => { d.buildings.push({ id: makeId('b'), name: `Building ${code}`, code, outdoor: false, floors: [floor] }); });
    setFloorId(floor.id);
  };

  return (
    <div className="editor">
      <header className="row wrap apart">
        <div><h1>{draftId ? 'Campus draft' : 'Campus'}</h1>{campus.sample && <p className="warn">This is the sample campus. Replace it before a real event.</p>}</div>
        <div className="row wrap">
          {dirty && <span className="warn">Unsaved changes</span>}
          {dirty && <Button kind="quiet" onClick={load}>Discard</Button>}
          <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Campus file" onChange={(e) => { const f = e.target.files?.[0]; if (f) { setPicked(null); void openFile(f); } e.target.value = ''; }} />
          <Button kind="quiet" onClick={() => setLibrary(true)}>Drafts and versions</Button>
          <Button kind="quiet" disabled={dirty} onClick={() => file.current?.click()}>Open a file</Button>
          {floors.length > 0 && <Button kind="quiet" onClick={saveFile}>Save to a file</Button>}
          <Button kind="main" disabled={!dirty} onClick={save}>{draftId ? 'Save draft' : 'Save campus'}</Button>
        </div>
      </header>
      {draftId && <DraftBar />}
      {library && <CampusLibrary onClose={() => { setPicked(null); setLibrary(false); }} />}
      {running && !draftId && <p className="small warn">A match is running. It keeps the campus it started with, so changes here apply to the next one.</p>}

      {floors.length === 0 ? (
        <section className="stack start-campus">
          <h2>Draw your campus</h2>
          <p>Add each building, upload a floor plan if you have one, then mark play zones, restricted areas and stations. Plans stay on your server and are shown only to people in the match.</p>
          <div className="row wrap"><Button kind="main" onClick={addBuilding}>Add a building</Button><Button onClick={loadSample}>Load the sample campus</Button></div>
        </section>
      ) : current && (
        <div className="editor-grid">
          <nav className="tree" aria-label="Buildings and floors">
            {campus.buildings.map((b) => (
              <div key={b.id}>
                <strong><b>{b.code}</b> {b.name}</strong>
                {b.floors.map((f) => <button key={f.id} type="button" aria-pressed={f.id === current.floor.id} onClick={() => { setFloorId(f.id); setPicked(null); }}>{f.name}</button>)}
                <button type="button" className="add" onClick={() => { const id = makeId('f'); edit((d) => { d.buildings.find((x) => x.id === b.id)!.floors.push({ id, name: `Floor ${b.floors.length}`, aspect: current.floor.aspect, hasPlan: false, zones: [] }); }); setFloorId(id); }}>+ Floor</button>
              </div>
            ))}
            <Button kind="quiet" onClick={addBuilding}>Add building</Button>
          </nav>
          <div className="stack">
            <div className="row wrap tools" role="group" aria-label="Tools">{TOOLS.map((t) => <button key={t.id} type="button" aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>{t.name}</button>)}</div>
            <p className="small soft">{TOOLS.find((t) => t.id === tool)!.help}</p>
            <Canvas key={current.floor.id} campus={campus} floor={current.floor} tool={tool} picked={picked} onPick={setPicked} onDone={() => setTool('select')} />
            <Review campus={campus} onChange={(review) => edit((d) => { d.review = review; })} />
            {problems.length > 0 && <div><h3>Before a match can start</h3><ul className="problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
          </div>
          <aside className="inspector">
            {picked?.kind === 'zone' && <ZonePanel campus={campus} id={picked.id} rings={rings} onGone={() => setPicked(null)} />}
            {picked?.kind === 'station' && <StationPanel campus={campus} id={picked.id} outdoor={current.building.outdoor} onGone={() => setPicked(null)} />}
            {!picked && <FloorPanel campus={campus} floorId={current.floor.id} />}
          </aside>
        </div>
      )}
    </div>
  );
}

function Canvas({ campus, floor, tool, picked, onPick, onDone }: { campus: Campus; floor: Floor; tool: Tool; picked: Picked; onPick: (p: Picked) => void; onDone: () => void }) {
  const { edit } = useCampus();
  const say = useHost((s) => s.say);
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Point[]>([]);
  const [drag, setDrag] = useState<{ kind: 'box' | 'station' | 'corner'; id?: string; index?: number; from: Point; to: Point } | null>(null);
  useEffect(() => setDraft([]), [tool]);

  const at = (e: ReactPointerEvent): Point => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x: clamp(p.x / floor.aspect), y: clamp(p.y) };
  };
  const zoneAt = (p: Point) => floor.zones.find((z) => z.kind === 'play' && pointInPolygon(p, z.polygon));
  const findFloor = (d: Campus) => d.buildings.flatMap((b) => b.floors).find((f) => f.id === floor.id)!;
  const addZone = (polygon: Point[]) => {
    const zone = newZone(eachZone(campus).length + 1, polygon);
    edit((d) => { findFloor(d).zones.push(zone); });
    onPick({ kind: 'zone', id: zone.id });
    setDraft([]);
    onDone();
  };

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = at(e);
    if (tool === 'select') { onPick(null); return; }
    if (tool === 'box') { svg.current!.setPointerCapture(e.pointerId); setDrag({ kind: 'box', from: p, to: p }); return; }
    if (tool === 'outline') {
      const [first] = draft;
      if (first && draft.length >= 3 && Math.hypot((first.x - p.x) * floor.aspect, first.y - p.y) < 30) addZone(draft);
      else if (draft.length < 40) setDraft([...draft, p]);
      return;
    }
    const zone = zoneAt(p);
    if (!zone) { say('Place stations inside a play zone', true); return; }
    const id = makeId('s');
    edit((d) => { d.checkpoints.push({ id, zoneId: zone.id, label: `Station ${campus.checkpoints.length + 1}`, position: p, enabled: true, loot: true, geo: null }); });
    onPick({ kind: 'station', id });
    onDone();
  };
  const move = (e: ReactPointerEvent<SVGSVGElement>) => { if (drag) setDrag({ ...drag, to: at(e) }); };
  const up = () => {
    if (!drag) return;
    const { kind, from, to, id, index } = drag;
    setDrag(null);
    if (kind === 'box') {
      const [x1, x2, y1, y2] = [Math.min(from.x, to.x), Math.max(from.x, to.x), Math.min(from.y, to.y), Math.max(from.y, to.y)];
      if (x2 - x1 >= 20 && y2 - y1 >= 20) addZone([{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }]);
      return;
    }
    if (from.x === to.x && from.y === to.y) return;
    if (kind === 'corner') edit((d) => { findFloor(d).zones.find((z) => z.id === id)!.polygon[index!] = to; });
    else {
      const zone = zoneAt(to);
      if (!zone) { say('Stations must stay inside a play zone', true); return; }
      edit((d) => { const s = d.checkpoints.find((c) => c.id === id)!; s.position = to; s.zoneId = zone.id; });
    }
  };
  const grab = (e: ReactPointerEvent, next: Omit<NonNullable<typeof drag>, 'from' | 'to'>) => {
    e.stopPropagation();
    svg.current!.setPointerCapture(e.pointerId);
    const p = at(e);
    setDrag({ ...next, from: p, to: p });
  };

  const shown: Floor = drag?.kind === 'corner'
    ? { ...floor, zones: floor.zones.map((z) => (z.id === drag.id ? { ...z, polygon: z.polygon.map((p, i) => (i === drag.index ? drag.to : p)) } : z)) } : floor;
  const pickedZone = picked?.kind === 'zone' ? shown.zones.find((z) => z.id === picked.id) : undefined;
  const w = (p: Point) => p.x * floor.aspect;
  const stations = campus.checkpoints.filter((c) => floor.zones.some((z) => z.id === c.zoneId));
  const numbers = stationNumbers(campus);
  return (
    <FloorMap
      floor={shown} zoneClass={(z) => `${z.kind === 'restricted' ? 'restricted' : z.core ? 'core' : ''} ${picked?.id === z.id ? 'picked' : ''}`}
      zoneNote={(z) => [z.kind === 'restricted' && (z.restriction ? RESTRICTION_NAMES[z.restriction] : 'No entry'), z.kind === 'play' && z.approved === false && 'Not approved', z.spawn && 'Spawn', z.core && 'Core', z.closesAtRing > 0 && `Closes ${z.closesAtRing}`].filter(Boolean).join(' · ')}
      stations={stations.map((s) => ({ id: s.id, label: `${numbers.get(s.id)} · ${s.label}`, short: String(numbers.get(s.id)), open: s.enabled && inPlay(s, floor.zones.find((z) => z.id === s.zoneId)), kind: picked?.id === s.id ? 'selected' : 'plain', position: drag?.kind === 'station' && drag.id === s.id ? drag.to : s.position }))}
      onZone={tool === 'select' ? (id) => onPick({ kind: 'zone', id }) : undefined}
      svgProps={{ ref: svg, onPointerDown: down, onPointerMove: move, onPointerUp: up, className: `editing ${tool}` }}
    >
      {tool === 'select' && stations.map((s) => (
        <circle key={s.id} className="grab" cx={w(s.position)} cy={s.position.y} r="34" tabIndex={0} role="button" aria-label={`Edit ${s.label}`}
          onPointerDown={(e) => { onPick({ kind: 'station', id: s.id }); grab(e, { kind: 'station', id: s.id }); }} onKeyDown={(e) => { if (e.key === 'Enter') onPick({ kind: 'station', id: s.id }); }} />
      ))}
      {tool === 'select' && pickedZone?.polygon.map((p, i) => <circle key={`${pickedZone.id}-${String(i)}`} className="handle" cx={w(p)} cy={p.y} r="13" onPointerDown={(e) => grab(e, { kind: 'corner', id: pickedZone.id, index: i })} />)}
      {drag?.kind === 'box' && <rect className="draft" x={Math.min(w(drag.from), w(drag.to))} y={Math.min(drag.from.y, drag.to.y)} width={Math.abs(w(drag.to) - w(drag.from))} height={Math.abs(drag.to.y - drag.from.y)} />}
      {draft.length > 0 && <><polyline className="draft" points={draft.map((p) => `${w(p)},${p.y}`).join(' ')} />{draft.map((p, i) => <circle key={`${p.x}-${p.y}-${String(i)}`} className={i === 0 ? 'handle first' : 'handle'} cx={w(p)} cy={p.y} r={i === 0 ? 18 : 10} pointerEvents="none" />)}</>}
    </FloorMap>
  );
}

function FloorPanel({ campus, floorId }: { campus: Campus; floorId: string }) {
  const { edit, dirty, setPlan, removePlan } = useCampus();
  const say = useHost((s) => s.say);
  const building = campus.buildings.find((b) => b.floors.some((f) => f.id === floorId))!;
  const floor = building.floors.find((f) => f.id === floorId)!;
  const file = useRef<HTMLInputElement>(null);
  const onBuilding = (change: (b: Campus['buildings'][number]) => void) => edit((d) => change(d.buildings.find((b) => b.id === building.id)!));
  const onFloor = (change: (f: Floor) => void) => onBuilding((b) => change(b.floors.find((f) => f.id === floorId)!));

  const upload = async (image: File) => {
    if (image.size > 4 * 1024 * 1024) { say('Use an image up to 4 MB', true); return; }
    let size: ImageBitmap;
    try { size = await createImageBitmap(image); } catch { say('That file is not an image this browser can read', true); return; }
    const aspect = Math.max(0.2, Math.min(5, size.width / size.height));
    size.close();
    await setPlan(floorId, image, Number(aspect.toFixed(3)));
  };

  return (
    <div className="stack">
      <h3>Building</h3>
      <div className="row"><div className="field code-field"><label htmlFor="b-code">Sign</label><input id="b-code" value={building.code} maxLength={3} onChange={(e) => { const v = e.target.value.toUpperCase(); onBuilding((b) => { b.code = v; }); }} /></div>
        <div className="field grow"><label htmlFor="b-name">Name</label><input id="b-name" value={building.name} maxLength={40} onChange={(e) => { const v = e.target.value; onBuilding((b) => { b.name = v; }); }} /></div></div>
      <label className="check"><input type="checkbox" checked={building.outdoor} onChange={(e) => { const v = e.target.checked; onBuilding((b) => { b.outdoor = v; }); }} />Outdoor area</label>
      {building.outdoor && <MapFitNote campus={campus} floor={floor} />}
      <h3>Floor</h3>
      <div className="field"><label htmlFor="f-name">Name</label><input id="f-name" value={floor.name} maxLength={40} onChange={(e) => { const v = e.target.value; onFloor((f) => { f.name = v; }); }} /></div>
      <div className="stack">
        <strong>Floor plan</strong>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} aria-label="Floor plan image" />
        <Button onClick={() => file.current?.click()}>{floor.hasPlan ? 'Replace the image' : 'Upload an image'}</Button>
        {floor.hasPlan && <Button kind="quiet" disabled={dirty} onClick={() => removePlan(floorId)}>Remove the image</Button>}
        <p className="small soft">PNG, JPEG or WebP, up to 4 MB. Uploading also saves the campus. Plans stay on your server and are not part of the program’s source.</p>
      </div>
      {!floor.hasPlan && <div className="field"><label htmlFor="aspect">Width to height: {floor.aspect.toFixed(1)}</label><input id="aspect" type="range" min="0.5" max="3" step="0.1" value={floor.aspect} onChange={(e) => { const v = Number(e.target.value); onFloor((f) => { f.aspect = v; }); }} /></div>}
      <ConfirmButton kind="danger" label={building.floors.length > 1 ? 'Delete floor' : 'Delete building'} title={`Delete ${building.floors.length > 1 ? floor.name : building.name}?`} confirm="Delete"
        onConfirm={async () => edit((d) => {
          const b = d.buildings.find((x) => x.id === building.id)!;
          if (b.floors.length > 1) b.floors = b.floors.filter((f) => f.id !== floorId); else d.buildings = d.buildings.filter((x) => x.id !== b.id);
          tidy(d);
        })}><p>Its zones, stations and missions go too, once you save.</p></ConfirmButton>
      <div className="field"><label htmlFor="c-name">Campus name</label><input id="c-name" value={campus.name} maxLength={60} onChange={(e) => { const v = e.target.value; edit((d) => { d.name = v; }); }} /></div>
      {campus.sample && <Button kind="quiet" onClick={() => edit((d) => { d.sample = false; d.buildings = []; d.checkpoints = []; d.missions = []; d.name = 'My campus'; })}>Clear the sample and start empty</Button>}
    </div>
  );
}

/** Says whether phones can be drawn on this outdoor map yet. */
function MapFitNote({ campus, floor }: { campus: Campus; floor: Floor }) {
  const known = campus.checkpoints.flatMap((c) => (c.geo && floor.zones.some((z) => z.id === c.zoneId) ? [{ position: c.position, geo: c.geo }] : []));
  const fit = fitMap(floor.aspect, known);
  if (!fit) return <p className="small warn">Phones cannot be shown on this map yet. Stand at two or more stations at least 30 metres apart, open each one here and press “Use where I am standing”. {known.length} done.</p>;
  const height = Math.round(1000 / fit.unitsPerMetre);
  return <p className={`small ${fit.errorM > 25 ? 'warn' : 'soft'}`}>Phones can be shown on this map. It covers about {Math.round(height * floor.aspect)} by {height} metres{known.length > 2 && `, and the stations fit to within ${Math.round(fit.errorM)} metres`}.{fit.errorM > 25 && ' Check that each station is in the right place on the plan.'}</p>;
}

function ZonePanel({ campus, id, rings, onGone }: { campus: Campus; id: string; rings: number; onGone: () => void }) {
  const { edit } = useCampus();
  const zone = eachZone(campus).find((z) => z.id === id);
  if (!zone) return null;
  const change = (apply: (z: Zone) => void) => edit((d) => apply(eachZone(d).find((z) => z.id === id)!));
  const stations = campus.checkpoints.filter((c) => c.zoneId === id).length;
  const restricted = zone.kind === 'restricted';
  return (
    <div className="stack">
      <h3>Zone</h3>
      <div className="field"><label htmlFor="z-name">Name</label><input id="z-name" value={zone.name} maxLength={40} onChange={(e) => { const v = e.target.value; change((z) => { z.name = v; }); }} /></div>
      <label className="check"><input type="checkbox" checked={restricted} disabled={stations > 0} onChange={(e) => { const v = e.target.checked; change((z) => { z.kind = v ? 'restricted' : 'play'; z.combat = !v; z.spawn = false; z.core = false; z.closesAtRing = 0; if (!v) delete z.restriction; }); }} />Restricted: nobody may enter</label>
      {restricted && <div className="field"><label htmlFor="z-why">What it is</label><select id="z-why" value={zone.restriction ?? ''} onChange={(e) => { const v = e.target.value; change((z) => { if (v) z.restriction = v as Zone['restriction']; else delete z.restriction; }); }}><option value="">Not said</option>{RESTRICTIONS.map((r) => <option key={r} value={r}>{RESTRICTION_NAMES[r]}</option>)}</select><span className="small soft">No station, spawn, clue, event or route can be here.</span></div>}
      {stations > 0 && <p className="small soft">Has {stations} {stations === 1 ? 'station' : 'stations'}, so it cannot be restricted.</p>}
      {!restricted && (
        <>
          <label className="check"><input type="checkbox" checked={zone.combat} onChange={(e) => { const v = e.target.checked; change((z) => { z.combat = v; }); }} />Combat allowed</label>
          <label className="check"><input type="checkbox" checked={zone.spawn} onChange={(e) => { const v = e.target.checked; change((z) => { z.spawn = v; }); }} />Squads can spawn here</label>
          <label className="check"><input type="checkbox" checked={zone.core} onChange={(e) => { const v = e.target.checked; change((z) => { z.core = v; if (v) z.closesAtRing = 0; }); }} />Shadow Core: hosts the finale</label>
          <label className="check"><input type="checkbox" checked={zone.approved !== false} onChange={(e) => { const v = e.target.checked; change((z) => { z.approved = v; }); }} />Approved for play. A place that is only known stays out of the match</label>
          <div className="field"><label htmlFor="z-people">People who fit in the whole zone</label><input id="z-people" type="number" min="1" max="2000" value={zone.capacity ?? ''} placeholder="Not measured" onChange={(e) => { const v = people(e.target.value); change((z) => { if (v) z.capacity = v; else delete z.capacity; }); }} /></div>
          {zone.core && <p className="small soft">Everyone gathers here at the end. Choose a large open space. You can mark more than one to spread people out.</p>}
          <div className="field"><label htmlFor="ring">Closes</label>
            <select id="ring" value={zone.closesAtRing} disabled={zone.core} onChange={(e) => { const v = Number(e.target.value); change((z) => { z.closesAtRing = v; }); }}>
              <option value={0}>{zone.core ? 'Never' : 'At the finale'}</option>
              {Array.from({ length: Math.max(rings, zone.closesAtRing) }, (_, i) => <option key={`ring-${String(i)}`} value={i + 1}>At closure {i + 1}</option>)}
            </select></div>
        </>
      )}
      <ConfirmButton kind="danger" label="Delete zone" title={`Delete ${zone.name}?`} confirm="Delete" onConfirm={async () => { edit((d) => { for (const b of d.buildings) for (const f of b.floors) f.zones = f.zones.filter((z) => z.id !== id); tidy(d); }); onGone(); }}><p>{stations ? `Its ${stations} stations and their missions go too.` : 'It has no stations.'}</p></ConfirmButton>
    </div>
  );
}

function StationPanel({ campus, id, outdoor, onGone }: { campus: Campus; id: string; outdoor: boolean; onGone: () => void }) {
  const { edit, codes } = useCampus();
  const say = useHost((s) => s.say);
  const station = campus.checkpoints.find((c) => c.id === id);
  if (!station) return null;
  const change = (apply: (s: Campus['checkpoints'][number]) => void) => edit((d) => apply(d.checkpoints.find((c) => c.id === id)!));
  const missions = campus.missions.filter((m) => m.checkpointId === id);
  const number = stationNumbers(campus).get(id);
  const useMyLocation = () => navigator.geolocation.getCurrentPosition(
    ({ coords }) => change((s) => { s.geo = { lat: Number(coords.latitude.toFixed(6)), lng: Number(coords.longitude.toFixed(6)), radiusM: 60 }; }),
    () => say('This device did not share its location', true), { enableHighAccuracy: true, timeout: 10_000 },
  );
  return (
    <div className="stack">
      <h3>Station</h3>
      <div className="field"><label htmlFor="s-label">Label on the poster</label><input id="s-label" value={station.label} maxLength={40} onChange={(e) => { const v = e.target.value; change((s) => { s.label = v; }); }} /></div>
      <div className="field"><label htmlFor="s-number">QR number</label><input id="s-number" type="number" min="1" max="999" value={station.number ?? ''} placeholder={String(number)} onChange={(e) => { const v = Number(e.target.value); change((s) => { if (v >= 1) s.number = Math.round(v); else delete s.number; }); }} />
        <span className="small soft">Printed on the poster. Until a squad finds it, this number is all they see.</span></div>
      <div className="field"><label htmlFor="s-clue">Clue for The Stalker</label><input id="s-clue" value={station.clue ?? ''} maxLength={120} placeholder="Where people wait for their coffee" onChange={(e) => { const v = e.target.value; change((s) => { s.clue = v; }); }} />
        <span className="small soft">The game adds the building, floor and zone by itself.</span></div>
      <div className="field"><label htmlFor="s-landmark">Landmark beside it</label><input id="s-landmark" value={station.landmark ?? ''} maxLength={80} placeholder="Next to the pantry" onChange={(e) => { const v = e.target.value; change((s) => { s.landmark = v; }); }} /></div>
      <div className="field"><label htmlFor="s-approach">Step-free way there</label><input id="s-approach" value={station.approach ?? ''} maxLength={200} placeholder="Lift beside reception, then left" onChange={(e) => { const v = e.target.value; change((s) => { s.approach = v; }); }} />
        <span className="small soft">Players see these two only once their squad has found the station.</span></div>
      <div className="field"><label htmlFor="s-people">People who fit here</label><input id="s-people" type="number" min="1" max="2000" value={station.capacity ?? ''} placeholder="As in the rules" onChange={(e) => { const v = people(e.target.value); change((s) => { if (v) s.capacity = v; else delete s.capacity; }); }} /></div>
      <label className="check"><input type="checkbox" checked={station.approved !== false} onChange={(e) => { const v = e.target.checked; change((s) => { s.approved = v; }); }} />Approved for play</label>
      <label className="check"><input type="checkbox" checked={station.enabled} onChange={(e) => { const v = e.target.checked; change((s) => { s.enabled = v; }); }} />In use</label>
      <label className="check"><input type="checkbox" checked={station.loot} onChange={(e) => { const v = e.target.checked; change((s) => { s.loot = v; }); }} />Gives each squad an item on its first visit</label>
      {codes?.[id] ? <p>Code: <strong className="tabular">{codes[id]}</strong></p> : <p className="small soft">Gets its code when you save.</p>}
      <p className="small soft">{missions.length === 0 ? 'No missions yet. Add some under Missions.' : `Missions: ${missions.map((m) => m.title).join(', ')}.`}</p>
      {(outdoor || station.geo) && (
        <fieldset className="stack"><legend>Outdoor location check</legend>
          <p className="small soft">Two or more of these on a map let the game show players’ live positions on it. Phones that share their location must also be near this point to scan here.</p>
          {station.geo ? (
            <>
              <div className="row"><div className="field grow"><label htmlFor="lat">Latitude</label><input id="lat" type="number" step="0.000001" min="-90" max="90" value={station.geo.lat} onChange={(e) => { const v = Number(e.target.value); change((s) => { s.geo!.lat = v; }); }} /></div>
                <div className="field grow"><label htmlFor="lng">Longitude</label><input id="lng" type="number" step="0.000001" min="-180" max="180" value={station.geo.lng} onChange={(e) => { const v = Number(e.target.value); change((s) => { s.geo!.lng = v; }); }} /></div></div>
              <div className="field"><label htmlFor="radius">Radius: {station.geo.radiusM} m</label><input id="radius" type="range" min="25" max="300" step="5" value={station.geo.radiusM} onChange={(e) => { const v = Number(e.target.value); change((s) => { s.geo!.radiusM = v; }); }} /></div>
              <Button kind="quiet" onClick={() => change((s) => { s.geo = null; })}>Remove location check</Button>
            </>
          ) : <Button onClick={useMyLocation}>Use where I am standing</Button>}
        </fieldset>
      )}
      <ConfirmButton kind="danger" label="Delete station" title={`Delete ${station.label}?`} confirm="Delete" onConfirm={async () => { edit((d) => removeStations(d, new Set([id]))); onGone(); }}><p>{missions.length ? `Its ${missions.length} missions go too. ` : ''}Its printed poster stops working once you save.</p></ConfirmButton>
    </div>
  );
}
