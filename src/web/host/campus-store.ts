import { useEffect } from 'react';
import { create } from 'zustand';
import type { Campus } from '../../shared/campus.ts';
import { api, planImage } from '../lib/api.ts';
import { forgetPlan } from '../ui/map.tsx';
import { planBlob, planUrl, readCampusFile, writeCampusFile } from './campus-file.ts';
import type { Plans } from './campus-file.ts';
import { act } from './store.ts';

interface Loaded { campus: Campus; revision: number; codes: Record<string, string>; prefix: string }
interface CampusStore extends Partial<Loaded> {
  dirty: boolean;
  /** Plan images from an opened file, waiting for Save. */
  plans?: Plans;
  load(): Promise<boolean>;
  edit(change: (draft: Campus) => void): void;
  save(): Promise<boolean>;
  loadSample(): Promise<boolean>;
  openFile(file: File): Promise<boolean>;
  saveFile(): Promise<boolean>;
}

/** The campus being edited. Nothing reaches the server until Save, so a half-drawn map never affects players. */
export const useCampusStore = create<CampusStore>((set, get) => ({
  dirty: false,
  load: () => act(async () => { set({ ...(await api<Loaded>('GET', '/api/host/campus')), dirty: false, plans: undefined }); }),
  edit(change) {
    const { campus } = get();
    if (!campus) return;
    const draft = structuredClone(campus);
    change(draft);
    set({ campus: draft, dirty: true });
  },
  save: () => act(async () => {
    const { campus, revision, plans } = get();
    const saved = await api<Loaded>('PUT', '/api/host/campus', { campus, revision });
    // Anything changed while this was on its way is still unsaved, so it stays on the screen.
    const untouched = () => get().campus === campus;
    if (!plans) { set(untouched() ? { ...saved, dirty: false } : { revision: saved.revision }); return; }
    // The campus is stored, but it counts as unsaved until its images are too, so that Save can be pressed again.
    set({ revision: saved.revision });
    for (const floor of saved.campus.buildings.flatMap((b) => b.floors)) {
      const plan = plans[floor.id];
      if (plan) await api('PUT', `/api/host/plans/${floor.id}`, planBlob(plan));
      else if (floor.hasPlan) await api('DELETE', `/api/host/plans/${floor.id}`);
      forgetPlan(floor.id);
    }
    const stored = await api<Loaded>('GET', '/api/host/campus');
    if (untouched()) set({ ...stored, dirty: false, plans: undefined });
  }, 'Campus saved'),
  loadSample: () => act(async () => { set({ ...(await api<Loaded>('POST', '/api/host/campus/sample', { revision: get().revision ?? 0 })), dirty: false, plans: undefined }); }, 'Sample campus loaded'),
  openFile: (file) => act(async () => {
    const { campus, plans } = readCampusFile(await file.text());
    // Images show once they are saved.
    for (const floor of campus.buildings.flatMap((b) => b.floors)) floor.hasPlan = false;
    set({ campus, plans, dirty: true });
  }, 'File opened. Look it over, then press Save campus'),
  saveFile: () => act(async () => {
    const { campus, plans: waiting } = get();
    if (!campus) return;
    const plans: Plans = { ...waiting };
    for (const floor of campus.buildings.flatMap((b) => b.floors)) if (floor.hasPlan) plans[floor.id] = await planUrl(await planImage(floor.id));
    const url = URL.createObjectURL(new Blob([writeCampusFile(campus, plans)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${campus.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '') || 'campus'}.campus.json`;
    a.click();
    URL.revokeObjectURL(url);
  }),
}));

export function useCampus(): CampusStore {
  const store = useCampusStore();
  const { campus, load } = store;
  useEffect(() => { if (!campus) void load(); }, [campus, load]);
  return store;
}

export const makeId = (prefix: string): string => `${prefix}-${Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
