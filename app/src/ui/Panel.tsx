import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import type { HNode, Hierarchy, ManualRoot } from '../types';
import { chainOf, hasManual, indexOf } from '../nav';
import { AddManual, ShapeList, SourceBadge } from './bits';
import { PartCard } from './PartCard';
import { OnThisCar } from './OnThisCar';
import { HistoryView, MyCarHome, PlanView, RecordView, WheelsView } from './MyCar';
import { DiagnoseHome, DtcView, IssueView, SymptomView, WeakView } from './Diagnose';
import { ExportView } from './Export';
import { PacksView } from './Packs';
import { taskTitle, type Task } from '../car';
import { TINTS, TINT_COLOR, useCarStatus } from '../status';
import type { Tab } from '../store';

/** Status dots for a list row: the node's own status, or what lies below an assembly or system. */
function StatusDots({ id }: { id: string }) {
  const status = useCarStatus();
  if (!status) return null;
  const own = status.byNode[id];
  if (own) return <i className="dot" style={{ background: TINT_COLOR[own.tint] }} title={own.reasons.map((r) => r.text).join('; ')} />;
  const roll = status.rollup[id];
  if (!roll) return null;
  return (
    <span className="dots" title="Service status of the parts inside">
      {TINTS.filter((t) => roll[t]).map((t) => (
        <i key={t} className="dot num" style={{ background: TINT_COLOR[t] }}>
          {roll[t]}
        </i>
      ))}
    </span>
  );
}

function SystemList({ data }: { data: Hierarchy }) {
  const open = useStore((s) => s.open);
  const hover = useStore((s) => s.hover);
  const hoverNode = useStore((s) => s.hoverNode);
  return (
    <>
      <h2>{data.vehicle.name}</h2>
      <p className="muted">
        {data.vehicle.length.toLocaleString()} × {data.vehicle.width.toLocaleString()} ×{' '}
        {data.vehicle.height.toLocaleString()} mm, wheelbase {data.vehicle.wheelbase.toLocaleString()} mm.{' '}
        <SourceBadge source={data.vehicle.sources.dimensions} />
      </p>
      <h3>Systems</h3>
      <ul className="systems">
        {data.systems.map((id) => {
          const n = data.nodes[id];
          return (
            <li key={id}>
              <button
                className={hoverNode === id ? 'hot' : ''}
                onClick={() => open(id)}
                onPointerEnter={() => hover(id)}
                onPointerLeave={() => hover(null)}
              >
                <i style={{ background: n.color }} />
                <span>
                  <b>{n.name}</b>
                  <small>{n.summary}</small>
                </span>
                <StatusDots id={id} />
                <span className="go">›</span>
              </button>
            </li>
          );
        })}
      </ul>
      {data.reference && (
        <>
          <h3>Reference</h3>
          <ul className="systems">
            <li>
              <button onClick={() => open(data.reference!)}>
                <i style={{ background: data.nodes[data.reference].color }} />
                <span>
                  <b>{data.nodes[data.reference].name}</b>
                  <small>{data.nodes[data.reference].summary}</small>
                </span>
                <span className="go">›</span>
              </button>
            </li>
          </ul>
        </>
      )}
      {!hasManual(data) && <AddManual />}
      {data.overviewPages.length > 0 && (
        <>
          <h3>Manual overview pages</h3>
          <ul className="links">
            {data.overviewPages.map((p) => (
              <li key={p.page}>
                <a href={p.url} target="_blank" rel="noreferrer">
                  {p.title} <small>p. {p.page}</small>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small">
        Shapes are stand-in boxes and tubes placed by position, not drawn to look like the real parts.
      </p>
      <Credits data={data} />
    </>
  );
}

/** Attribution for any third-party 3D model on screen, as its licence asks. */
function Credits({ data }: { data: Hierarchy }) {
  const source = useStore((s) => s.bodySource);
  const body = data.vehicle.bodyModel;
  const lines = [
    body?.credit && source === 'model' ? `Body shell: ${body.credit}` : null,
  ].filter((l): l is string => Boolean(l));
  if (!lines.length) return null;
  return (
    <p className="muted small">
      {lines.map((l) => (
        <span key={l}>
          {l}
          <br />
        </span>
      ))}
    </p>
  );
}

function ManualRoots({ roots, title }: { roots: ManualRoot[]; title: string }) {
  if (!roots.length) return null;
  return (
    <>
      <h4>{title}</h4>
      <ul className="links">
        {roots.map((r) => (
          <li key={r.id}>
            {r.url ? (
              <a href={r.url} target="_blank" rel="noreferrer">
                {r.path.slice(-2).join(' › ')}
              </a>
            ) : (
              <span>{r.path.slice(-2).join(' › ')}</span>
            )}{' '}
            <small>
              {r.notFitted ?? `${r.pages} ${r.pages === 1 ? 'page' : 'pages'}${r.torques ? ` · ${r.torques} torques` : ''}`}
            </small>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Child nodes (assemblies of a system, parts of an assembly) as a tappable list. */
function ChildList({ data, node, title }: { data: Hierarchy; node: HNode; title: string }) {
  const open = useStore((s) => s.open);
  const hover = useStore((s) => s.hover);
  const hoverNode = useStore((s) => s.hoverNode);
  const [q, setQ] = useState('');
  const drawn = indexOf(data).drawn;
  const kids = useMemo(() => {
    const all = node.children.map((id) => data.nodes[id]);
    const needle = q.trim().toLowerCase();
    return needle ? all.filter((k) => k.name.toLowerCase().includes(needle)) : all;
  }, [data, node, q]);
  if (!node.children.length) return null;
  return (
    <>
      <h3>
        {title} <span className="count">{node.children.length}</span>
      </h3>
      {node.children.length > 10 && (
        <input
          className="filter"
          type="search"
          placeholder={`Filter ${title.toLowerCase()}`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={`Filter ${title.toLowerCase()}`}
        />
      )}
      <ul className="systems kids">
        {kids.map((k) => (
          <li key={k.id}>
            <button
              className={`${hoverNode === k.id ? 'hot' : ''} ${k.notFitted ? 'dim' : ''}`}
              onClick={() => open(k.id)}
              onPointerEnter={() => hover(k.id)}
              onPointerLeave={() => hover(null)}
            >
              <span>
                <b>{k.name}</b>
                {k.summary && <small>{k.summary}</small>}
                <small className="badges">
                  {k.notFitted ? <span className="b nf">not fitted</span> : null}
                  {drawn.has(k.id) ? <span className="b placed">in 3D</span> : null}
                  {k.kind === 'assembly' && <span className="b">{k.children.length} parts</span>}
                  {k.stats.pages > 0 && <span className="b">{k.stats.pages} pages</span>}
                  {k.stats.torques > 0 && <span className="b">{k.stats.torques} torques</span>}
                  {(k.stats.partNumbers ?? 0) > 0 && <span className="b">{k.stats.partNumbers} part nos.</span>}
                </small>
              </span>
              <StatusDots id={k.id} />
              <span className="go">›</span>
            </button>
          </li>
        ))}
        {kids.length === 0 && <li className="muted small">Nothing matches “{q}”.</li>}
      </ul>
    </>
  );
}

function Where({ node }: { node: HNode }) {
  if (!node.location?.text) return null;
  return (
    <>
      <h3>Where it is</h3>
      <p>
        {node.location.text} <SourceBadge source={node.location.source} />
      </p>
    </>
  );
}

function SystemCard({ data, sys }: { data: Hierarchy; sys: HNode }) {
  const roots = sys.manualRoots ?? [];
  const fitted = roots.filter((r) => !r.notFitted);
  const notFitted = roots.filter((r) => r.notFitted);
  const drilled = sys.children.length > 0;
  return (
    <>
      <h2>
        <i style={{ background: sys.color }} /> {sys.name}
      </h2>
      <p>{sys.summary}</p>
      <Where node={sys} />
      <ChildList data={data} node={sys} title="Assemblies" />
      <OnThisCar data={data} node={sys} />
      <ShapeList node={sys} shapes={sys.shapes} title="Main components" />
      {hasManual(data) ? (
        <>
          <h3>In the manual</h3>
          <p className="muted small">
            {sys.stats.pages.toLocaleString()} pages, {sys.stats.torques} torque values, {sys.stats.images.toLocaleString()}{' '}
            images mapped to this system. Links open the manual's own index page in a new tab.
          </p>
        </>
      ) : (
        <AddManual short />
      )}
      <ManualRoots title="Repair and Diagnosis" roots={fitted.filter((r) => r.section === 'repair')} />
      <ManualRoots title="Parts and Labor" roots={fitted.filter((r) => r.section === 'parts')} />
      <ManualRoots title="Not fitted to this car" roots={notFitted} />
      {!drilled && <p className="muted small">Assemblies and parts below this level are not built yet.</p>}
    </>
  );
}

function AssemblyCard({ data, node }: { data: Hierarchy; node: HNode }) {
  const sys = chainOf(data, node.id)[0];
  return (
    <>
      <h2>
        <i style={{ background: sys.color }} /> {node.name}
      </h2>
      {node.summary && <p>{node.summary}</p>}
      {node.note && <p className="note">{node.note}</p>}
      <Where node={node} />
      {node.notFitted && (
        <p className="note nf">
          Not on this car. The manual covers this equipment, so it is kept here to be searchable, but nothing in this
          group is drawn.
        </p>
      )}
      {!node.bbox && !node.notFitted && sys.kind !== 'reference' && (
        <p className="muted small">This group has no placeholder of its own; the 3D view stays on {sys.name}.</p>
      )}
      <ShapeList node={node} shapes={node.shapes} title="Shown in 3D" />
      <ChildList data={data} node={node} title={sys.kind === 'reference' ? 'Entries' : 'Parts'} />
      {sys.kind !== 'reference' && <OnThisCar data={data} node={node} />}
    </>
  );
}

function ReferenceCard({ data, node }: { data: Hierarchy; node: HNode }) {
  return (
    <>
      <h2>
        <i style={{ background: node.color }} /> {node.name}
      </h2>
      <p>{node.summary}</p>
      <p className="muted small">
        These manual sections are not physical parts, so they are not on the 3D model. Pages that belong to a named
        part (its fluid, its service step) are on that part's card instead.
      </p>
      <ChildList data={data} node={node} title="Sections" />
    </>
  );
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'systems', label: 'Systems' },
  { id: 'mycar', label: 'My car' },
  { id: 'diagnose', label: 'Diagnose' },
];

function Tabs() {
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const car = useStore((s) => s.car);
  const diag = useStore((s) => s.diag);
  // "My car" needs this car's record; "Diagnose" needs only the diagnose data, which builds without one.
  const tabs = TABS.filter((t) => t.id === 'systems' || (t.id === 'mycar' ? car : car || diag));
  if (tabs.length < 2) return null;
  return (
    <div className="tabs" role="tablist" aria-label="Panel">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

function TaskView({ task }: { task: Task }) {
  switch (task.kind) {
    case 'plan':
      return <PlanView />;
    case 'issue':
      return <IssueView id={task.id} />;
    case 'symptom':
      return <SymptomView id={task.id} />;
    case 'dtc':
      return <DtcView code={task.code} />;
    case 'wheels':
      return <WheelsView />;
    case 'history':
      return <HistoryView />;
    case 'record':
      return <RecordView />;
    case 'weak':
      return <WeakView id={task.id} />;
    case 'export':
      return <ExportView />;
    case 'packs':
      return <PacksView />;
  }
}

export function Panel() {
  const data = useStore((s) => s.data)!;
  const car = useStore((s) => s.car);
  const diag = useStore((s) => s.diag);
  const focus = useStore((s) => s.focus);
  const tab = useStore((s) => s.tab);
  const task = useStore((s) => s.task);
  const sheetOpen = useStore((s) => s.sheetOpen);
  const setSheet = useStore((s) => s.setSheet);
  const panelHidden = useStore((s) => s.panelHidden);
  const setPanelHidden = useStore((s) => s.setPanelHidden);
  const node = focus ? data.nodes[focus] : null;
  const scroll = useRef<HTMLDivElement>(null);
  const taskKey = task ? JSON.stringify(task) : '';
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
  }, [focus, tab, taskKey]);
  // Diagnose guides need the diagnose data; everything else needs this car's record.
  const showTask = !node && task && (['issue', 'symptom', 'dtc', 'weak'].includes(task.kind) ? diag : car) ? task : null;
  const title = node ? node.name : task ? taskTitle(task, car, diag) : TABS.find((t) => t.id === tab)!.label;
  const selected = useStore((s) => s.selected);
  // One level up the hierarchy, leaving any open manual page or diagram where it is.
  const parent = node?.parent && node.parent !== data.root ? data.nodes[node.parent] : null;
  const up: { label: string; go: () => void } | null = (() => {
    const st = useStore.getState();
    const leave = () => useStore.setState({ focus: null, selected: null, hoverNode: null, hoverShape: null, exploded: false });
    if (node && selected) return { label: node.name, go: () => st.select(null) };
    if (node && task) return { label: taskTitle(task, car, diag), go: leave };
    if (node) return parent ? { label: parent.name, go: () => st.open(parent.id) } : { label: 'Car', go: leave };
    if (showTask) return { label: tab === 'diagnose' ? 'Diagnose' : 'My car', go: () => st.openTask(null) };
    return null;
  })();
  return (
    <aside className={`panel ${sheetOpen ? 'open' : ''}`} aria-label={title}>
      {/* Wide layouts: tuck the panel off the right edge so the model gets the whole screen. */}
      <button
        className="side-toggle"
        onClick={() => setPanelHidden(!panelHidden)}
        aria-expanded={!panelHidden}
        aria-label={panelHidden ? 'Show panel' : 'Hide panel'}
        title={panelHidden ? 'Show panel' : 'Hide panel'}
      >
        {panelHidden ? '‹' : '›'}
      </button>
      <button
        className="grab"
        onClick={() => setSheet(!sheetOpen)}
        aria-expanded={sheetOpen}
        aria-label={sheetOpen ? 'Collapse panel' : 'Expand panel'}
      >
        <span />
        <b>
          {title} <i className="grab-chev">{sheetOpen ? '▾' : '▴'}</i>
        </b>
      </button>
      {!node && !task && <Tabs />}
      <div className="scroll" ref={scroll}>
        {up && (
          <button className="backto" onClick={up.go} title="Back one level (Esc)">
            ‹ Back to {up.label}
          </button>
        )}
        {showTask && <TaskView task={showTask} />}
        {!node && !showTask && (tab === 'systems' || (tab === 'mycar' && !car) || (tab === 'diagnose' && !car && !diag)) && <SystemList data={data} />}
        {!node && !showTask && tab === 'mycar' && car && <MyCarHome />}
        {!node && !showTask && tab === 'diagnose' && (car || diag) && (diag ? <DiagnoseHome /> : <p className="muted">Diagnose data is not built.</p>)}
        {node?.kind === 'system' && <SystemCard data={data} sys={node} />}
        {node?.kind === 'reference' && <ReferenceCard data={data} node={node} />}
        {node?.kind === 'assembly' && <AssemblyCard data={data} node={node} />}
        {node?.kind === 'part' && <PartCard data={data} node={node} />}
      </div>
    </aside>
  );
}
