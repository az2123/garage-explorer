import { useStore } from '../store';
import type { HNode, Shape, Source } from '../types';
import { hasManual, pageUrl } from '../nav';

/** Every location or spec statement carries one of these. Manual pages open in the viewer pane. */
export function SourceBadge({ source }: { source: Source }) {
  const data = useStore((s) => s.data)!;
  const openPage = useStore((s) => s.openPage);
  if (source.kind === 'manual' && source.pages?.length) {
    return (
      <span className="src manual">
        Manual{' '}
        {source.pages.map((p, i) => (
          <span key={p}>
            {i > 0 && ', '}
            <PageLink page={p} onOpen={() => openPage({ page: p, url: pageUrl(data, p), title: `Manual p. ${p}` })} />
          </span>
        ))}
        {source.note && <em> · {source.note}</em>}
      </span>
    );
  }
  return (
    <span className="src general" title={source.note}>
      general knowledge — verify{source.note ? ` · ${source.note}` : ''}
    </span>
  );
}

/**
 * "p. 4772" that opens the page in the viewer; a normal link underneath, so open-in-new-tab still works.
 * Without a manual it is the page number as plain text: a reference to look up, not a link to nothing.
 */
export function PageLink({ page, onOpen, children }: { page: number; onOpen: () => void; children?: React.ReactNode }) {
  const data = useStore((s) => s.data)!;
  if (!hasManual(data)) {
    return (
      <span className="pageref" title="A page of the service manual. Add a manual to open it here.">
        {children ?? `p. ${page}`}
      </span>
    );
  }
  return (
    <a
      href={pageUrl(data, page)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {children ?? `p. ${page}`}
    </a>
  );
}

/** The one place that says what a manual would add, shown where its content would otherwise be. */
export function AddManual({ short }: { short?: boolean }) {
  if (short) {
    return <p className="muted small">Procedures, torques, part numbers and diagrams appear here once a service manual is added.</p>;
  }
  return (
    <div className="note addmanual">
      <b>No service manual added.</b> The car, its systems and the parts placed on it are all here. Procedures, torque
      values, part numbers, diagrams, fault codes and many more parts appear once you add a manual: an offline copy,
      unzipped, with an <code>index.html</code> and a <code>pages</code> folder, that you have the right to use. Set{' '}
      <code>MANUAL_DIR</code> in <code>config.json</code> to its folder, check it with{' '}
      <code>ingest\.venv\Scripts\python ingest\check_manual.py</code>, then build the data again. Page numbers shown as “Manual p. N” refer
      to that manual. Details are in <code>docs/SETUP.md</code>.
    </div>
  );
}

/** The stand-in shapes that belong to the opened node itself. */
export function ShapeList({ node, shapes, title }: { node: HNode; shapes: Shape[]; title: string }) {
  const selected = useStore((s) => s.selected);
  const select = useStore((s) => s.select);
  const hover = useStore((s) => s.hover);
  const hoverShape = useStore((s) => s.hoverShape);
  const visible = shapes;
  if (!visible.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul className="shapes">
        {visible.map((sh) => (
          <li key={sh.id}>
            <button
              className={`${selected === sh.id ? 'on' : ''} ${hoverShape === sh.id ? 'hot' : ''}`}
              onClick={() => select(selected === sh.id ? null : sh.id)}
              onPointerEnter={() => hover(null, sh.id)}
              onPointerLeave={() => hover(null)}
              aria-pressed={selected === sh.id}
              data-node={node.id}
            >
              <b>
                {sh.label}
                {sh.aftermarket && <span className="tag am">aftermarket</span>}
              </b>
              {sh.where && <small>{sh.where}</small>}
              {sh.aftermarket && <small className="amnote">{sh.aftermarket}</small>}
              {/* Part positions show only their manual citation; positions not from the manual carry no badge. */}
              {sh.source.kind === 'manual' && <SourceBadge source={sh.source} />}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
