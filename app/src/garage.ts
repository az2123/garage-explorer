// The app's own writable state: notes, the service log, checklist ticks and
// diagnose answers. Kept on this device (IndexedDB, mirrored in localStorage
// for a fast start) and, whenever the PC is reachable, in state/garage.json
// there. Entries merge one by one, newest edit wins, so the desktop and a phone
// in the garage can both make changes; the phone's go up when it reconnects.
// The maintenance record (.md) is never written; see ui/Export.tsx.
import { create } from 'zustand';
import { idbGet, idbSet } from './idb';

export interface Note {
  text: string;
  updatedAt: number;
}

export interface LogEntry {
  id: string;
  /** yyyy-mm-dd */
  date: string;
  mileage: number | null;
  title: string;
  detail: string;
  nodes: string[];
  kind: 'service' | 'check' | 'topup' | 'note';
  /** id of the plan line whose tick-box wrote this entry */
  plan?: string;
  updatedAt: number;
  deleted?: boolean;
}

export interface Check {
  done: boolean;
  date: string;
  mileage: number | null;
  updatedAt: number;
}

export interface Answer {
  value: string | boolean | null;
  note?: string;
  updatedAt: number;
}

export interface GarageDoc {
  schema: number;
  mileage: { value: number; date: string; updatedAt: number } | null;
  notes: Record<string, Note>;
  log: Record<string, LogEntry>;
  checks: Record<string, Check>;
  answers: Record<string, Answer>;
}

type Sync = 'local' | 'saving' | 'saved' | 'offline';

interface GarageState extends GarageDoc {
  sync: Sync;
  setNote(node: string, text: string): void;
  addLog(e: Omit<LogEntry, 'id' | 'updatedAt'> & { id?: string }): string;
  updateLog(id: string, patch: Partial<LogEntry>): void;
  deleteLog(id: string): void;
  setCheck(key: string, done: boolean, date: string, mileage: number | null): void;
  setAnswer(key: string, value: Answer['value'], note?: string): void;
  setMileage(value: number, date: string): void;
  importDoc(doc: unknown): void;
  pull(): Promise<void>;
  /** load this device's copy, pull from the PC, and keep retrying while the PC is unreachable */
  start(): void;
  /** when the PC last confirmed it holds everything (ms since epoch) */
  syncedAt: number | null;
}

const KEY = 'garage-v1';
const MAPS = ['notes', 'log', 'checks', 'answers'] as const;

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function empty(): GarageDoc {
  return { schema: 1, mileage: null, notes: {}, log: {}, checks: {}, answers: {} };
}

const stamp = (e: { updatedAt?: number } | null | undefined) => (e && typeof e.updatedAt === 'number' ? e.updatedAt : 0);

/** Same rule as app/server/state.mjs: per entry, the most recent edit wins. */
export function mergeDocs(a: Partial<GarageDoc> | null, b: Partial<GarageDoc> | null): GarageDoc {
  const out = empty();
  for (const k of MAPS) {
    const left = (a?.[k] ?? {}) as Record<string, { updatedAt?: number }>;
    const right = (b?.[k] ?? {}) as Record<string, { updatedAt?: number }>;
    const target = out[k] as Record<string, unknown>;
    for (const id of new Set([...Object.keys(left), ...Object.keys(right)])) {
      target[id] = stamp(right[id]) > stamp(left[id]) ? right[id] : (left[id] ?? right[id]);
    }
  }
  out.mileage = stamp(b?.mileage) > stamp(a?.mileage) ? b!.mileage! : (a?.mileage ?? b?.mileage ?? null);
  return out;
}

function loadLocal(): GarageDoc {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return mergeDocs(empty(), JSON.parse(raw) as GarageDoc);
  } catch {
    /* storage unavailable or corrupt */
  }
  return empty();
}

const docOf = (s: GarageDoc): GarageDoc => ({
  schema: 1,
  mileage: s.mileage,
  notes: s.notes,
  log: s.log,
  checks: s.checks,
  answers: s.answers,
});

let pushTimer: ReturnType<typeof setTimeout> | undefined;

export const useGarage = create<GarageState>()((set, get) => {
  const saveLocal = () => {
    const doc = docOf(get());
    void idbSet(KEY, doc);
    try {
      localStorage.setItem(KEY, JSON.stringify(doc));
    } catch {
      /* storage unavailable */
    }
  };
  const push = async () => {
    set({ sync: 'saving' });
    try {
      const r = await fetch('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(docOf(get())),
      });
      if (!r.ok) throw new Error(String(r.status));
      // Merge again: the user may have typed while the request was in flight.
      set({ ...mergeDocs((await r.json()) as GarageDoc, docOf(get())), sync: 'saved', syncedAt: Date.now() });
      saveLocal();
    } catch {
      set({ sync: 'offline' });
    }
  };
  let started = false;
  const changed = () => {
    saveLocal();
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void push(), 600);
  };

  return {
    ...loadLocal(),
    sync: 'local',
    syncedAt: null,
    setNote: (node, text) => {
      set((s) => ({ notes: { ...s.notes, [node]: { text, updatedAt: Date.now() } } }));
      changed();
    },
    addLog: (e) => {
      const id = e.id ?? `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      set((s) => ({ log: { ...s.log, [id]: { ...e, id, updatedAt: Date.now() } } }));
      changed();
      return id;
    },
    updateLog: (id, patch) => {
      const cur = get().log[id];
      if (!cur) return;
      set((s) => ({ log: { ...s.log, [id]: { ...cur, ...patch, id, updatedAt: Date.now() } } }));
      changed();
    },
    deleteLog: (id) => get().updateLog(id, { deleted: true }),
    setCheck: (key, done, date, mileage) => {
      set((s) => ({ checks: { ...s.checks, [key]: { done, date, mileage, updatedAt: Date.now() } } }));
      changed();
    },
    setAnswer: (key, value, note) => {
      set((s) => ({ answers: { ...s.answers, [key]: { value, note: note ?? s.answers[key]?.note, updatedAt: Date.now() } } }));
      changed();
    },
    setMileage: (value, date) => {
      set({ mileage: { value, date, updatedAt: Date.now() } });
      changed();
    },
    importDoc: (doc) => {
      set(mergeDocs(docOf(get()), doc as GarageDoc));
      changed();
    },
    pull: async () => {
      try {
        const r = await fetch('/api/state', { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const server = (await r.json()) as GarageDoc;
        const local = docOf(get());
        const merged = mergeDocs(server, local);
        set({ ...merged, sync: 'saved', syncedAt: Date.now() });
        saveLocal();
        // Anything this browser had that the PC did not goes up now.
        if (JSON.stringify(merged) !== JSON.stringify(mergeDocs(empty(), server))) void push();
      } catch {
        set({ sync: 'offline' });
      }
    },
    start: () => {
      if (started) return;
      started = true;
      void (async () => {
        const stored = await idbGet<GarageDoc>(KEY);
        if (stored) set(mergeDocs(stored, docOf(get())));
        await get().pull();
      })();
      // Pick up the other device's changes, and send ours once the PC is back.
      const again = () => {
        if (document.visibilityState === 'visible') void get().pull();
      };
      window.addEventListener('online', again);
      window.addEventListener('focus', again);
      document.addEventListener('visibilitychange', again);
      setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        if (get().sync === 'offline' || Date.now() - (get().syncedAt ?? 0) > 60_000) void get().pull();
      }, 20_000);
    },
  };
});

export function liveLog(log: Record<string, LogEntry>): LogEntry[] {
  return Object.values(log)
    .filter((e) => !e.deleted)
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);
}

if (import.meta.env.DEV) (window as unknown as { garage: typeof useGarage }).garage = useGarage;
