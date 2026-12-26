import { useEffect } from 'react';
import { create } from 'zustand';
import type { Campus } from '../../shared/campus.ts';
import type { CampusReport } from '../../shared/protocol.ts';
import { api, planImage } from '../lib/api.ts';
import { forgetPlan } from '../ui/map.tsx';
import { planBlob, planUrl, readCampusFile, writeCampusFile } from './campus-file.ts';
import type { Plans } from './campus-file.ts';
import { act } from './store.ts';

export interface Loaded { campus: Campus; revision: number; codes: Record<string, string>; prefix: string }
export interface DraftRow { id: string; name: string; stations: number; at: string }
interface DraftLoaded { campus: Campus; revision: number; report: CampusReport }
interface CampusStore {
  /** What players get. Printing and the live map always use this one. */
  live: Loaded | null;
  /** What is on the drawing board: the live campus, or a draft that no player can see. */
  campus?: Campus; revision?: number; codes?: Record<string, string>; prefix?: string;
  draftId: string | null; report: CampusReport | null;
  /** The floor that got another id last, so that the editor keeps showing it. */
  moved: { from: string; to: string } | null;
  dirty: boolean;
  load(): Promise<boolean>;
  edit(change: (draft: Campus) => void): void;
  save(): Promise<boolean>;
  loadSample(): Promise<boolean>;
  openDraft(id: string): Promise<boolean>;
  /** Back to the campus that players get. */
  closeDraft(): Promise<boolean>;
  activate(): Promise<boolean>;
  /** A file never replaces the live campus. It becomes a draft. */
  openFile(file: File): Promise<boolean>;
  setPlan(floorId: string, image: Blob, aspect: number): Promise<boolean>;
  removePlan(floorId: string): Promise<boolean>;
  saveFile(): Promise<boolean>;
}

const sameBytes = async (a: Blob, b: Blob): Promise<boolean> => {
  if (a.size !== b.size) return false;
  const [x, y] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map((buffer) => new Uint8Array(buffer)) as [Uint8Array, Uint8Array];
  return x.every((v, i) => v === y[i]);
};
const floorsOf = (c: Campus) => c.buildings.flatMap((b) => b.floors);

/** The campus being edited. Nothing reaches the server until Save, so a half-drawn map never affects players. */
export const useCampusStore = create<CampusStore>((set, get) => {
  const showLive = (live: Loaded) => set({ live, ...live, draftId: null, report: null, dirty: false });
  const fetchLive = async () => { const live = await api<Loaded>('GET', '/api/host/campus'); set({ live }); return live; };
  const showDraft = (id: string, d: DraftLoaded) => set({ ...d, draftId: id, codes: get().live?.codes ?? {}, prefix: get().live?.prefix, dirty: false });
  const move = (floorId: string) => { const before = get().moved; const to = makeId('f'); set({ moved: { from: before?.to === floorId ? before.from : floorId, to } }); return to; };
  const saved = async (): Promise<void> => {
    const { campus, revision, draftId } = get();
    // Anything changed while this was on its way is still unsaved, so it stays on the screen.
    const untouched = () => get().campus === campus && get().draftId === draftId;
    if (draftId) {
      const d = await api<DraftLoaded>('PUT', `/api/host/drafts/${draftId}`, { campus, revision });
      set(untouched() ? { ...d, dirty: false } : { revision: d.revision, report: d.report });
      return;
    }
    const live = await api<Loaded>('PUT', '/api/host/campus', { campus, revision });
    set(untouched() ? { live, ...live, dirty: false } : get().draftId === draftId ? { live, revision: live.revision } : { live });
  };
  return {
  live: null, dirty: false, draftId: null, report: null, moved: null,
  load: () => act(async () => {
    const { draftId } = get();
    const live = await fetchLive();
    if (draftId) showDraft(draftId, await api<DraftLoaded>('GET', `/api/host/drafts/${draftId}`)); else showLive(live);
  }),
  edit(change) {
    const { campus } = get();
    if (!campus) return;
    const draft = structuredClone(campus);
    change(draft);
    set({ campus: draft, dirty: true });
  },
  save: () => act(saved, 'Campus saved'),
  loadSample: () => act(async () => { showLive(await api<Loaded>('POST', '/api/host/campus/sample', { revision: get().live?.revision ?? 0 })); }, 'Sample campus loaded'),
  openDraft: (id) => act(async () => { if (!get().live) await fetchLive(); showDraft(id, await api<DraftLoaded>('GET', `/api/host/drafts/${id}`)); }),
  closeDraft: () => act(async () => showLive(await fetchLive())),
  activate: () => act(async () => {
    const { draftId } = get();
    const live = await fetchLive();
    const next = await api<Loaded>('POST', `/api/host/drafts/${draftId}/activate`, { revision: live.revision });
    for (const f of floorsOf(next.campus)) forgetPlan(f.id);
    showLive(next);
  }, 'This is the current campus now'),
  openFile: (file) => act(async () => {
    const { campus, plans } = readCampusFile(await file.text());
    const upload: [string, Blob][] = [];
    for (const floor of floorsOf(campus)) {
      const plan = plans[floor.id];
      floor.hasPlan = Boolean(plan);
      if (!plan) continue;
      const image = planBlob(plan);
      const stored = await planImage(floor.id).catch(() => null);
      if (stored && (await sameBytes(stored, image))) continue;
      // Another campus already has a picture for a floor with this id. This one gets an id, and a picture, of its own.
      if (stored) floor.id = makeId('f');
      upload.push([floor.id, image]);
    }
    const { id } = await api<{ id: string }>('POST', '/api/host/drafts', { campus });
    for (const [floorId, image] of upload) await api('PUT', `/api/host/plans/${floorId}`, image);
    await get().openDraft(id);
  }, 'Opened as a draft. Players still get the current campus'),
  setPlan: (floorId, image, aspect) => act(async () => {
    // In a draft, a new picture must not change the floor of the campus that players get.
    const id = get().draftId ? move(floorId) : floorId;
    get().edit((d) => { const f = floorsOf(d).find((x) => x.id === floorId)!; f.id = id; f.aspect = aspect; });
    // The floor has to exist on the server before it can own a plan.
    await saved();
    await api('PUT', `/api/host/plans/${id}`, image);
    forgetPlan(id);
    if (get().draftId) { get().edit((d) => { floorsOf(d).find((x) => x.id === id)!.hasPlan = true; }); await saved(); } else await get().load();
  }, 'Floor plan added'),
  removePlan: (floorId) => act(async () => {
    if (get().draftId) { const id = move(floorId); get().edit((d) => { const f = floorsOf(d).find((x) => x.id === floorId)!; f.hasPlan = false; f.id = id; }); await saved(); return; }
    await api('DELETE', `/api/host/plans/${floorId}`);
    forgetPlan(floorId);
    await get().load();
  }, 'Floor plan removed'),
  saveFile: () => act(async () => {
    const { campus } = get();
    if (!campus) return;
    const plans: Plans = {};
    for (const floor of campus.buildings.flatMap((b) => b.floors)) if (floor.hasPlan) plans[floor.id] = await planUrl(await planImage(floor.id));
    const url = URL.createObjectURL(new Blob([writeCampusFile(campus, plans)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${campus.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '') || 'campus'}.campus.json`;
    a.click();
    URL.revokeObjectURL(url);
  }),
  };
});

/** The campus that players get, whatever is on the drawing board. */
export function useLiveCampus(): Loaded | null {
  const live = useCampusStore((s) => s.live);
  const load = useCampusStore((s) => s.load);
  useEffect(() => { if (!live) void load(); }, [live, load]);
  return live;
}

export function useCampus(): CampusStore {
  const store = useCampusStore();
  const { campus, load } = store;
  useEffect(() => { if (!campus) void load(); }, [campus, load]);
  return store;
}

export const makeId = (prefix: string): string => `${prefix}-${Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
