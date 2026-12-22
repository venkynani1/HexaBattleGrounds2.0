import { useEffect } from 'react';
import { create } from 'zustand';
import type { Campus } from '../../shared/campus.ts';
import { api } from '../lib/api.ts';
import { act } from './store.ts';

interface Loaded { campus: Campus; revision: number; codes: Record<string, string>; prefix: string }
interface CampusStore extends Partial<Loaded> {
  dirty: boolean;
  load(): Promise<boolean>;
  edit(change: (draft: Campus) => void): void;
  save(): Promise<boolean>;
  loadSample(): Promise<boolean>;
}

/** The campus being edited. Nothing reaches the server until Save, so a half-drawn map never affects players. */
export const useCampusStore = create<CampusStore>((set, get) => ({
  dirty: false,
  load: () => act(async () => { set({ ...(await api<Loaded>('GET', '/api/host/campus')), dirty: false }); }),
  edit(change) {
    const { campus } = get();
    if (!campus) return;
    const draft = structuredClone(campus);
    change(draft);
    set({ campus: draft, dirty: true });
  },
  save: () => act(async () => {
    const { campus, revision } = get();
    set({ ...(await api<Loaded>('PUT', '/api/host/campus', { campus, revision })), dirty: false });
  }, 'Campus saved'),
  loadSample: () => act(async () => { set({ ...(await api<Loaded>('POST', '/api/host/campus/sample', { revision: get().revision ?? 0 })), dirty: false }); }, 'Sample campus loaded'),
}));

export function useCampus(): CampusStore {
  const store = useCampusStore();
  const { campus, load } = store;
  useEffect(() => { if (!campus) void load(); }, [campus, load]);
  return store;
}

export const makeId = (prefix: string): string => `${prefix}-${Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
