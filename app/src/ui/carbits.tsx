// Small pieces shared by the My car and Diagnose views.
import { Fragment, type ReactNode } from 'react';
import { useStore } from '../store';
import type { AnySource, MdBlock, ScanFile } from '../car';
import { indexOf, pageUrl } from '../nav';
import { TINT_COLOR, TINT_LABEL, type Tint } from '../status';
import { useOfflinePages } from '../packs';
import { useGarage } from '../garage';
import { PageLink, SourceBadge } from './bits';

/** **bold** and `code` only; the record and the transcription use nothing else inline. */
export function Md({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : <Fragment key={i}>{p}</Fragment>,
      )}
    </>
  );
}

/** A block of the record or the transcription, shown as written. */
export function Blocks({ blocks }: { blocks: MdBlock[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        if (b.type === 'p')
          return (
            <p key={i}>
              <Md text={b.text} />
            </p>
          );
        if (b.type === 'h3') return <h4 key={i}>{b.text}</h4>;
        if (b.type === 'list')
          return (
            <ul key={i} className="mdlist">
              {b.items.map((it, j) => (
                <li key={j}>
                  {it.checked !== null && <span className="box">{it.checked ? '☑' : '☐'}</span>}
                  <Md text={it.text} />
                </li>
              ))}
            </ul>
          );
        return (
          <div key={i} className="tablewrap">
            <table className="mdtable">
              <thead>
                <tr>
                  {b.head.map((h, j) => (
                    <th key={j}>
                      <Md text={h} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j}>
                    {r.map((c, k) => (
                      <td key={k}>
                        <Md text={c} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </>
  );
}

/** Where a statement comes from: the manual (with page links), the record, or general knowledge. */
export function Src({ source }: { source: AnySource }) {
  if (source.kind === 'record') {
    return (
      <span className="src record">
        your record{source.section ? ` §${source.section}` : ''}
        {source.note ? ` · ${source.note}` : ''}
      </span>
    );
  }
  return <SourceBadge source={source} />;
}

export function Dot({ tint, title }: { tint: Tint; title?: string }) {
  return <i className="dot" style={{ background: TINT_COLOR[tint] }} title={title ?? TINT_LABEL[tint]} />;
}

/** Buttons that open the named parts. Hovering one lights it up in 3D. */
export function NodeChips({ ids, label }: { ids: string[]; label?: string }) {
  const data = useStore((s) => s.data)!;
  const open = useStore((s) => s.open);
  const hover = useStore((s) => s.hover);
  const drawn = indexOf(data).drawn;
  const list = ids.filter((id) => data.nodes[id]);
  if (!list.length) return null;
  return (
    <div className="chips">
      {label && <span className="chiplabel">{label}</span>}
      {list.map((id) => (
        <button key={id} className="chip" onClick={() => open(id)} onPointerEnter={() => hover(id)} onPointerLeave={() => hover(null)}>
          {data.nodes[id].name}
          {drawn.has(id) && data.nodes[id].shapes.length > 0 ? <small>3D</small> : null} ›
        </button>
      ))}
    </div>
  );
}

/** Manual pages as buttons that open in the viewer pane. */
export function PageButtons({ pages }: { pages: { page: number; label: string }[] }) {
  const data = useStore((s) => s.data)!;
  const openPage = useStore((s) => s.openPage);
  const here = useOfflinePages();
  const offline = useGarage((s) => s.sync === 'offline');
  if (!pages.length) return null;
  return (
    <ul className="proc">
      {pages.map((p) => (
        <li key={`${p.page}${p.label}`}>
          <PageLink page={p.page} onOpen={() => openPage({ page: p.page, url: pageUrl(data, p.page), title: p.label })}>
            <b>{p.label}</b>
            <small>
              Manual p. {p.page}
              {here.has(p.page) ? <span className="b placed">on this device</span> : offline ? <span className="b warn">needs the PC</span> : null}
            </small>
          </PageLink>
        </li>
      ))}
    </ul>
  );
}

/** Invoice scans as thumbnails; tap to see the full image. */
export function ScanThumbs({ files, caption }: { files: ScanFile[]; caption: string }) {
  const openImage = useStore((s) => s.openImage);
  if (!files.length) return null;
  return (
    <div className="scans">
      {files.map((f, i) => (
        <button
          key={f.file}
          onClick={() => openImage({ url: f.url, page: 0, caption: `${caption}${files.length > 1 ? ` · ${i + 1} of ${files.length}` : ''}`, scan: f.file })}
          title={f.file}
        >
          <img src={f.url} alt={`Scan: ${caption}`} loading="lazy" />
        </button>
      ))}
    </div>
  );
}

export function Section({ title, count, children, open }: { title: ReactNode; count?: number; children: ReactNode; open?: boolean }) {
  return (
    <details className="fold" open={open}>
      <summary>
        {title}
        {count !== undefined && <span className="count">{count}</span>}
      </summary>
      {children}
    </details>
  );
}
