import { useStore } from '../store';
import { chainOf } from '../nav';
import { taskTitle } from '../car';
import { useGarage } from '../garage';
import { usePacks } from '../packs';

export function Breadcrumbs() {
  const data = useStore((s) => s.data)!;
  const focus = useStore((s) => s.focus);
  const selected = useStore((s) => s.selected);
  const home = useStore((s) => s.home);
  const open = useStore((s) => s.open);
  const select = useStore((s) => s.select);
  const task = useStore((s) => s.task);
  const car = useStore((s) => s.car);
  const diag = useStore((s) => s.diag);
  const back = useStore((s) => s.back);
  const chain = chainOf(data, focus);
  const last = chain[chain.length - 1];
  const shape = last && selected ? last.shapes.find((x) => x.id === selected) : null;
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <button className={!last && !task ? 'here' : ''} onClick={home} aria-current={!last && !task ? 'page' : undefined}>
        Car
      </button>
      {task && (
        <span className="crumb">
          <span className="sep">›</span>
          <button className={!last ? 'here task' : 'task'} onClick={() => last && back()} aria-current={!last ? 'page' : undefined}>
            {taskTitle(task, car, diag)}
          </button>
        </span>
      )}
      {chain.map((n) => {
        const here = n === last && !shape;
        return (
          <span key={n.id} className="crumb">
            <span className="sep">›</span>
            <button
              className={here ? 'here' : ''}
              onClick={() => (n === last ? select(null) : open(n.id))}
              aria-current={here ? 'page' : undefined}
            >
              {n.name}
            </button>
          </span>
        );
      })}
      {shape && (
        <span className="crumb">
          <span className="sep">›</span>
          <button className="here" aria-current="page">
            {shape.label}
          </button>
        </span>
      )}
    </nav>
  );
}

export function TopBar() {
  const focus = useStore((s) => s.focus);
  const selected = useStore((s) => s.selected);
  const exploded = useStore((s) => s.exploded);
  const bodyMode = useStore((s) => s.bodyMode);
  const labels = useStore((s) => s.labels);
  const theme = useStore((s) => s.theme);
  const task = useStore((s) => s.task);
  const tab = useStore((s) => s.tab);
  const overlay = useStore((s) => s.overlay);
  const hasCar = useStore((s) => s.car !== null);
  const hasDiag = useStore((s) => s.diag !== null);
  const manual = useStore((s) => s.data?.manualUrlPrefix !== null);
  const bodyModel = useStore((s) => s.data?.vehicle.bodyModel ?? null);
  const bodySource = useStore((s) => s.bodySource);
  const offline = useGarage((s) => s.sync === 'offline');
  const packCount = usePacks((s) => Object.keys(s.device).length);
  const s = useStore.getState();
  const canBack = Boolean(focus || selected || exploded || task || tab !== 'systems');
  return (
    <header className="topbar">
      <div className="lead">
        <button className="back" onClick={s.back} disabled={!canBack} aria-label="Back one level" title="Back (Esc)">
          ‹
        </button>
        <Breadcrumbs />
      </div>
      <div className="tools" role="toolbar" aria-label="View options">
        {offline && hasCar && (
          <button className="offline" onClick={() => manual && s.openTask({ kind: 'packs' })} title="The PC cannot be reached. Changes are kept on this device and sent when it is back.">
            Offline{packCount ? ` · ${packCount} ${packCount === 1 ? 'pack' : 'packs'}` : ''}
          </button>
        )}
        <button className="find" onClick={() => s.setSearching(true)} title={manual ? 'Search parts, part numbers and fault codes (/)' : 'Search parts and symptoms (/)'}>
          Search
        </button>
        {hasCar && (
          <button
            className={overlay !== 'none' ? 'on' : ''}
            onClick={() => s.setOverlay(overlay === 'none' ? 'status' : overlay === 'status' && hasDiag ? 'weak' : 'none')}
            title="Colour the car by service status (S), then by known weak points (W)"
          >
            {overlay === 'none' ? 'Colours off' : overlay === 'status' ? 'Status' : 'Weak points'}
          </button>
        )}
        {!hasCar && hasDiag && (
          <button
            className={overlay === 'weak' ? 'on' : ''}
            onClick={() => s.setOverlay(overlay === 'weak' ? 'none' : 'weak')}
            aria-pressed={overlay === 'weak'}
            title="Colour the car by known weak points (W)"
          >
            Weak points
          </button>
        )}
        <button
          className={exploded ? 'on' : ''}
          onClick={s.toggleExploded}
          aria-pressed={exploded}
          title="Pull the parts apart (E)"
        >
          {exploded ? 'Assemble' : 'Explode'}
        </button>
        <button onClick={s.cycleBody} title="Body shell: ghost, solid, hidden (B)">
          Body {bodyMode}
        </button>
        {bodyModel && (
          <button
            className={bodySource === 'model' ? 'on' : ''}
            onClick={s.toggleBodySource}
            aria-pressed={bodySource === 'model'}
            title="Switch between the drawn body and the 3D model (G)"
          >
            Shell: {bodySource === 'model' ? (bodyModel.label ?? 'model') : 'drawn'}
          </button>
        )}
        <button className={labels ? 'on' : ''} onClick={s.toggleLabels} aria-pressed={labels} title="Labels (L)">
          Labels
        </button>
        <button onClick={s.toggleTheme} title="Light or dark theme">
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    </header>
  );
}
