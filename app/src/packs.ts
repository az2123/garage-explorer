// Job packs: the manual pages, diagrams and invoice scans one job needs, so a
// phone or tablet can work without the PC. A pack is built on the PC (the
// server lists the files and their sizes in state/packs/<id>.json) and then
// downloaded explicitly on each device into its own cache, "pack-<id>", which
// the service worker (sw/sw.js) serves from. Nothing is downloaded silently.
import { useMemo } from 'react';
import { create } from 'zustand';
import type { AnySource, Diagnose, MyCar } from './car';
import type { Hierarchy } from './types';
import { idbGet, idbSet } from './idb';

/** A job the app knows how to pack, worked out from the record and the diagnose data. */
export interface PackPlan {
  id: string;
  title: string;
  summary: string;
  /** pages the job's steps cite: always in the pack */
  core: number[];
  /** every other manual page of the parts involved: optional */
  extra: number[];
  nodes: string[];
  /** invoice scans that mention these parts: optional */
  scans: string[];
}

/** What the PC holds for a built pack. */
export interface PackManifest {
  id: string;
  title: string;
  summary: string;
  nodes: string[];
  pages: number[];
  scans: string[];
  files?: { url: string; bytes: number }[];
  fileCount?: number;
  bytes: number;
  missing: string[];
  builtAt: string;
}

/** A pack as downloaded to this device. */
export interface DevicePack {
  id: string;
  title: string;
  builtAt: string;
  downloadedAt: string;
  bytes: number;
  files: number;
  failed: number;
  pages: number[];
  nodes: string[];
}

const pagesOf = (s: AnySource | undefined) => (s && s.kind === 'manual' ? (s.pages ?? []) : []);
const uniq = (a: number[]) => [...new Set(a)].sort((x, y) => x - y);
const slug = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);

function finish(data: Hierarchy, car: MyCar, p: Omit<PackPlan, 'extra' | 'scans'>): PackPlan {
  const core = uniq(p.core);
  const all = uniq(p.nodes.flatMap((n) => (data.nodes[n]?.pages ?? []).map((pg) => pg.page)));
  const scans = [
    ...new Set(car.history.filter((v) => v.nodes.some((n) => p.nodes.includes(n))).flatMap((v) => v.files.map((f) => f.file))),
  ];
  return { ...p, core, extra: all.filter((x) => !core.includes(x)), scans };
}

export function packPlans(data: Hierarchy, car: MyCar | null, diag: Diagnose | null): PackPlan[] {
  if (!car) return [];
  const out: PackPlan[] = [];
  const lines = car.plan.groups.flatMap((g) => g.lines);
  const name = car.plan.title.replace(/ plan$/i, '');
  out.push(
    finish(data, car, {
      id: `service-${slug(name)}`,
      title: name,
      summary: `All ${lines.length} checklist lines: their procedures, torques, fluids and the pages their specs cite.`,
      core: lines.flatMap((l) => [
        ...l.procedures.map((p) => p.page),
        ...l.specs.flatMap((s) => pagesOf(s.source)),
        ...l.steps.flatMap((s) => pagesOf(s.source)),
      ]),
      nodes: [...new Set(lines.flatMap((l) => l.nodes))],
    }),
  );
  for (const is of diag?.issues ?? []) {
    if (is.state !== 'open') continue;
    out.push(
      finish(data, car, {
        id: `issue-${is.id}`,
        title: `Diagnose: ${is.title}`,
        summary: `The guided checks for ${is.title.toLowerCase()}, with every page the steps and causes cite.`,
        core: [
          ...(is.steps ?? []).flatMap((s) => [...(s.pages ?? []).map((p) => p.page), ...pagesOf(s.source)]),
          ...(is.facts ?? []).flatMap((f) => pagesOf(f.source)),
          ...(is.causes ?? []).flatMap((c) => pagesOf(c.source)),
        ],
        nodes: [...new Set([...is.nodes, ...(is.causes ?? []).flatMap((c) => c.nodes), ...(is.steps ?? []).flatMap((s) => s.nodes)])],
      }),
    );
  }
  out.push(
    finish(data, car, {
      id: 'wheels',
      title: 'Wheels and tires',
      summary: 'Wheel-bolt procedure, tire pressures and the wheel, tire and hub pages.',
      core: [...car.wheels.lugBolts, ...car.wheels.manualPressures].flatMap((s) => pagesOf(s.source)),
      nodes: car.wheels.nodes,
    }),
  );
  return out;
}

export interface PackOptions {
  allPages: boolean;
  scans: boolean;
}

export function packRequest(plan: PackPlan, opt: PackOptions) {
  return {
    id: plan.id,
    title: plan.title,
    summary: plan.summary,
    nodes: plan.nodes,
    pages: opt.allPages ? [...plan.core, ...plan.extra] : plan.core,
    scans: opt.scans ? plan.scans : [],
  };
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 120)}`);
  return (await r.json()) as T;
}

export const mb = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`);

interface Progress {
  done: number;
  total: number;
  bytes: number;
  failed: number;
}

interface PacksState {
  device: Record<string, DevicePack>;
  /** packs built on the PC; null until fetched, or when the PC is unreachable */
  server: PackManifest[] | null;
  serverError: string | null;
  progress: Record<string, Progress>;
  loadDevice(): Promise<void>;
  refresh(): Promise<void>;
  estimate(req: ReturnType<typeof packRequest>): Promise<PackManifest>;
  build(req: ReturnType<typeof packRequest>): Promise<PackManifest>;
  download(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  removeFromPc(id: string): Promise<void>;
}

const KEY = 'packs-v1';
const cacheName = (id: string) => `pack-${id}`;

export const usePacks = create<PacksState>()((set, get) => ({
  device: {},
  server: null,
  serverError: null,
  progress: {},
  loadDevice: async () => {
    const stored = (await idbGet<Record<string, DevicePack>>(KEY)) ?? {};
    // A pack whose cache the browser has cleared is no longer on the device.
    const names = 'caches' in window ? await caches.keys() : [];
    const device = Object.fromEntries(Object.entries(stored).filter(([id]) => names.includes(cacheName(id))));
    set({ device });
  },
  refresh: async () => {
    try {
      const r = await api<{ packs: PackManifest[] }>('/api/packs');
      set({ server: r.packs, serverError: null });
    } catch (e) {
      set({ serverError: e instanceof Error ? e.message : String(e) });
    }
  },
  estimate: (req) =>
    api<PackManifest>('/api/packs?dryRun=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) }),
  build: async (req) => {
    const m = await api<PackManifest>('/api/packs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    await get().refresh();
    return m;
  },
  download: async (id) => {
    if (!('caches' in window)) throw new Error('This browser cannot store files offline (it needs HTTPS).');
    const m = await api<PackManifest>(`/api/packs/${id}`);
    const files = m.files ?? [];
    const total = files.length;
    const prog: Progress = { done: 0, total, bytes: 0, failed: 0 };
    const tick = () => set((s) => ({ progress: { ...s.progress, [id]: { ...prog } } }));
    tick();
    // Fill a fresh cache, then swap it in, so a half-finished update never replaces a working pack.
    const temp = `${cacheName(id)}-new`;
    await caches.delete(temp);
    const cache = await caches.open(temp);
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const f = files[next++];
        try {
          const r = await fetch(f.url, { cache: 'no-store' });
          if (!r.ok) throw new Error(String(r.status));
          await cache.put(f.url, r);
          prog.bytes += f.bytes;
        } catch {
          prog.failed++;
        }
        prog.done++;
        tick();
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (prog.failed === total && total > 0) {
      await caches.delete(temp);
      set((s) => {
        const { [id]: _, ...rest } = s.progress;
        return { progress: rest };
      });
      throw new Error('None of the files could be downloaded. Is the PC reachable?');
    }
    // Copy into the real cache name (Cache Storage has no rename).
    await caches.delete(cacheName(id));
    const final = await caches.open(cacheName(id));
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (res) await final.put(req, res);
    }
    await caches.delete(temp);
    const rec: DevicePack = {
      id,
      title: m.title,
      builtAt: m.builtAt,
      downloadedAt: new Date().toISOString(),
      bytes: prog.bytes,
      files: total - prog.failed,
      failed: prog.failed,
      pages: m.pages,
      nodes: m.nodes,
    };
    const device = { ...get().device, [id]: rec };
    await idbSet(KEY, device);
    set((s) => {
      const { [id]: _, ...rest } = s.progress;
      return { device, progress: rest };
    });
  },
  remove: async (id) => {
    if ('caches' in window) await caches.delete(cacheName(id));
    const { [id]: _, ...device } = get().device;
    await idbSet(KEY, device);
    set({ device });
  },
  removeFromPc: async (id) => {
    await api(`/api/packs/${id}`, { method: 'DELETE' });
    await get().refresh();
  },
}));

/** Manual pages held by the packs on this device. */
export function useOfflinePages(): Set<number> {
  const device = usePacks((s) => s.device);
  return useMemo(() => new Set(Object.values(device).flatMap((p) => p.pages)), [device]);
}
