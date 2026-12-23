import { create } from 'zustand';
import type { BodyMode, Hierarchy, PresetId } from './types';
import type { Diagnose, MyCar, Task } from './car';

type Theme = 'dark' | 'light';
export type Tab = 'systems' | 'mycar' | 'diagnose';
/** Colouring laid over the 3D model: service status, or the known weak points. */
export type Overlay = 'none' | 'status' | 'weak';

/** A manual page shown in the viewer pane. */
export interface OpenPage {
  page: number;
  url: string;
  title: string;
}

/** A manual diagram or an invoice scan shown full-screen. */
export interface OpenImage {
  url: string;
  /** manual page the diagram is on; 0 for a scan */
  page: number;
  caption: string;
  /** file name in service records/, when the image is an invoice scan */
  scan?: string;
}

interface State {
  data: Hierarchy | null;
  /** this car's record and diagnose data; null when data/my_car.json has not been built */
  car: MyCar | null;
  diag: Diagnose | null;
  error: string | null;
  /** null = whole car; otherwise the id of the node that is opened (system, assembly or part) */
  focus: string | null;
  /** shape selected inside the opened node */
  selected: string | null;
  /** node under the pointer, in 3D or in a list */
  hoverNode: string | null;
  hoverShape: string | null;
  exploded: boolean;
  bodyMode: BodyMode;
  /** which shell is drawn when the map names a body model: the procedural one or the model */
  bodySource: 'drawn' | 'model';
  labels: boolean;
  preset: PresetId;
  /** bumped on every preset click so re-selecting the same preset re-frames */
  presetNonce: number;
  theme: Theme;
  sheetOpen: boolean;
  /** Side panel tucked away (wide layouts) so the model gets the whole screen. */
  panelHidden: boolean;
  viewer: OpenPage | null;
  image: OpenImage | null;
  searching: boolean;
  /** car-level tab of the panel */
  tab: Tab;
  /** a job, guide or list shown in the panel instead of a hierarchy node */
  task: Task | null;
  overlay: Overlay;
  /** placeholders to pick out in 3D while a task step is hovered or open */
  highlight: string[];

  setData(d: Hierarchy): void;
  setCar(car: MyCar | null, diag: Diagnose | null): void;
  setTab(t: Tab): void;
  openTask(t: Task | null): void;
  setOverlay(o: Overlay): void;
  setHighlight(shapes: string[]): void;
  setError(e: string): void;
  open(id: string): void;
  back(): void;
  home(): void;
  select(shape: string | null): void;
  hover(node: string | null, shape?: string | null): void;
  toggleExploded(): void;
  cycleBody(): void;
  toggleBodySource(): void;
  toggleLabels(): void;
  setPreset(p: PresetId): void;
  toggleTheme(): void;
  setSheet(open: boolean): void;
  setPanelHidden(hidden: boolean): void;
  openPage(p: OpenPage | null): void;
  openImage(i: OpenImage | null): void;
  setSearching(on: boolean): void;
}

function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    if (v && (allowed as readonly string[]).includes(v)) return v as T;
  } catch {
    /* storage unavailable */
  }
  return fallback;
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

function storedTheme(): Theme {
  try {
    const t = localStorage.getItem('theme-v2');
    if (t === 'light' || t === 'dark') return t;
  } catch {
    /* storage unavailable */
  }
  return 'light';
}

export const useStore = create<State>()((set, get) => ({
  data: null,
  car: null,
  diag: null,
  error: null,
  focus: null,
  selected: null,
  hoverNode: null,
  hoverShape: null,
  exploded: false,
  bodyMode: 'ghost',
  // "-v2": the 997.2 model became the default, so an older saved choice doesn't override it
  bodySource: stored('bodySource-v2', ['drawn', 'model'] as const, 'model'),
  labels: true,
  preset: 'iso',
  presetNonce: 0,
  theme: storedTheme(),
  sheetOpen: false,
  panelHidden: false,
  viewer: null,
  image: null,
  searching: false,
  tab: 'systems',
  task: null,
  overlay: 'none',
  highlight: [],

  setData: (data) => set({ data }),
  setCar: (car, diag) => set({ car, diag }),
  setTab: (tab) => set({ tab, task: null, focus: null, selected: null, highlight: [], exploded: false, sheetOpen: true, panelHidden: false }),
  openTask: (task) =>
    set((s) => ({
      task,
      tab: task ? (['issue', 'symptom', 'dtc', 'weak'].includes(task.kind) ? 'diagnose' : 'mycar') : s.tab,
      focus: null,
      selected: null,
      highlight: [],
      exploded: false,
      sheetOpen: true,
      panelHidden: false,
      overlay: task?.kind === 'weak' ? 'weak' : s.overlay,
    })),
  setOverlay: (overlay) => set({ overlay }),
  setHighlight: (highlight) => {
    const cur = get().highlight;
    if (cur.length !== highlight.length || cur.some((x, i) => x !== highlight[i])) set({ highlight });
  },
  setError: (error) => set({ error }),
  open: (id) => {
    const d = get().data;
    if (!d?.nodes[id] || id === d.root) return;
    set({ focus: id, selected: null, hoverNode: null, hoverShape: null, exploded: false, sheetOpen: true, panelHidden: false });
  },
  back: () => {
    const s = get();
    if (s.searching) set({ searching: false });
    else if (s.image) set({ image: null });
    else if (s.viewer) set({ viewer: null });
    else if (s.selected) set({ selected: null });
    else if (s.focus && s.task) set({ focus: null, hoverNode: null, hoverShape: null, exploded: false });
    else if (s.focus && s.data) {
      const parent = s.data.nodes[s.focus]?.parent ?? null;
      set({ focus: parent && parent !== s.data.root ? parent : null, hoverNode: null, hoverShape: null, exploded: false });
    } else if (s.task) set({ task: null, highlight: [] });
    else if (s.exploded) set({ exploded: false });
    else if (s.tab !== 'systems') set({ tab: 'systems' });
  },
  home: () => set({ focus: null, selected: null, hoverNode: null, hoverShape: null, exploded: false, task: null, highlight: [] }),
  select: (selected) =>
    set({ selected, sheetOpen: selected ? true : get().sheetOpen, panelHidden: selected ? false : get().panelHidden }),
  hover: (hoverNode, hoverShape = null) => {
    const s = get();
    if (s.hoverNode !== hoverNode || s.hoverShape !== hoverShape) set({ hoverNode, hoverShape });
  },
  toggleExploded: () => set((s) => ({ exploded: !s.exploded })),
  cycleBody: () =>
    set((s) => ({ bodyMode: s.bodyMode === 'ghost' ? 'solid' : s.bodyMode === 'solid' ? 'hidden' : 'ghost' })),
  toggleLabels: () => set((s) => ({ labels: !s.labels })),
  setPreset: (preset) => set((s) => ({ preset, presetNonce: s.presetNonce + 1 })),
  toggleBodySource: () => {
    const bodySource = get().bodySource === 'drawn' ? 'model' : 'drawn';
    remember('bodySource-v2', bodySource);
    set({ bodySource });
  },
  toggleTheme: () => {
    const theme: Theme = get().theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem('theme-v2', theme);
    } catch {
      /* storage unavailable */
    }
    set({ theme });
  },
  setSheet: (sheetOpen) => set({ sheetOpen }),
  setPanelHidden: (panelHidden) => set({ panelHidden }),
  // without a manual there is no page to show
  openPage: (viewer) => set({ viewer: get().data?.manualUrlPrefix === null ? null : viewer }),
  openImage: (image) => set({ image }),
  setSearching: (searching) => set({ searching }),
}));

// Handy when poking at the app from the browser console during development.
if (import.meta.env.DEV) (window as unknown as { explorer: typeof useStore }).explorer = useStore;
