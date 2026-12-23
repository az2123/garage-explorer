import { useEffect } from 'react';
import { useStore } from './store';
import { CAR } from './carIdentity';
import type { Hierarchy } from './types';
import type { Diagnose, MyCar } from './car';
import { useGarage } from './garage';
import { usePacks } from './packs';
import { Scene } from './scene/Scene';
import { TopBar } from './ui/TopBar';
import { Panel } from './ui/Panel';
import { Labels } from './ui/Labels';
import { ManualViewer } from './ui/ManualViewer';
import { Lightbox } from './ui/Lightbox';
import { Search } from './ui/Search';

function useHierarchy() {
  const setData = useStore((s) => s.setData);
  const setError = useStore((s) => s.setError);
  const setCar = useStore((s) => s.setCar);
  useEffect(() => {
    let alive = true;
    // This car's record and the diagnose data are optional: without them the app is the plain explorer.
    const optional = <T,>(url: string) =>
      fetch(url)
        .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
        .catch(() => null);
    void Promise.all([optional<MyCar>('/data/my_car.json'), optional<Diagnose>('/data/diagnose.json')]).then(([car, diag]) => {
      if (alive) setCar(car, diag);
    });
    useGarage.getState().start();
    void usePacks.getState().loadDevice();
    fetch('/data/hierarchy.json')
      .then((r) => {
        if (!r.ok) throw new Error(`data/hierarchy.json: HTTP ${r.status}`);
        return r.json() as Promise<Hierarchy>;
      })
      .then((d) => alive && setData(d))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [setData, setError, setCar]);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const s = useStore.getState();
      const k = e.key.toLowerCase();
      if (k === '/') s.setSearching(true);
      else if (k === 'escape' || k === 'backspace') s.back();
      else if (k === 'e') s.toggleExploded();
      else if (k === 'b') s.cycleBody();
      else if (k === 'g' && s.data?.vehicle.bodyModel) s.toggleBodySource();
      else if (k === 'l') s.toggleLabels();
      else if (k === 's' && s.car) s.setOverlay(s.overlay === 'status' ? 'none' : 'status');
      else if (k === 'w' && s.diag) s.setOverlay(s.overlay === 'weak' ? 'none' : 'weak');
      else if (k === 'm' && s.car) s.setTab('mycar');
      else if (k === 'd' && s.diag) s.setTab('diagnose');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function App() {
  useHierarchy();
  useShortcuts();
  const data = useStore((s) => s.data);
  const error = useStore((s) => s.error);
  const theme = useStore((s) => s.theme);
  const panelHidden = useStore((s) => s.panelHidden);
  const viewer = useStore((s) => s.viewer !== null);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (error) {
    return (
      <div className="splash">
        <h1>{CAR.app.name}</h1>
        <p>Could not load the car data ({error}).</p>
        <p>
          Build it from the repo root with <code>ingest\.venv\Scripts\python ingest\build_hierarchy.py</code>, then
          reload.
        </p>
      </div>
    );
  }
  if (!data) return <div className="splash">Loading…</div>;

  return (
    <div className={`app ${viewer ? 'viewing' : ''} ${panelHidden ? 'panel-hidden' : ''}`}>
      <div className="stage">
        <Scene />
        <Labels />
      </div>
      <TopBar />
      <ManualViewer />
      <Panel />
      <Lightbox />
      <Search />
    </div>
  );
}
