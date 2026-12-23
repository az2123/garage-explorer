import { useMemo, useState } from 'react';
import { useStore } from '../store';
import type { HNode, Hierarchy, LaborRow, PageRef, PartNumberRow, Torque } from '../types';
import { chainOf, drawnFocus, hasManual, pageUrl } from '../nav';
import { AddManual, PageLink, ShapeList, SourceBadge } from './bits';
import { OnThisCar } from './OnThisCar';

const THUMBS = 8;
const PAGE_CAP = 25;

function useOpeners(data: Hierarchy, node: HNode) {
  const openPage = useStore((s) => s.openPage);
  const openImage = useStore((s) => s.openImage);
  const byPage = useMemo(() => new Map((node.pages ?? []).map((p) => [p.page, p])), [node]);
  const title = (page: number, fallback?: string) => {
    const p = byPage.get(page);
    return p ? `${node.name} · ${p.label}` : fallback ?? `Manual p. ${page}`;
  };
  return {
    page: (page: number, fallback?: string) => openPage({ page, url: pageUrl(data, page), title: title(page, fallback) }),
    image: (url: string, page: number) => openImage({ url, page, caption: title(page) }),
  };
}

/** "p. N" citation for one row of a table. */
function Cite({ page, onOpen }: { page: number; onOpen: () => void }) {
  return (
    <span className="cite">
      <PageLink page={page} onOpen={onOpen} />
    </span>
  );
}

function torqueValue(t: Torque): string {
  const nm = t.nm?.length ? `${t.nm.map((v) => +v.toFixed(1)).join(' / ')} Nm` : '';
  const ft = t.ftlb?.length ? `${t.ftlb.map((v) => +v.toFixed(1)).join(' / ')} ft-lb` : '';
  return [nm, ft].filter(Boolean).join(' · ');
}

function Torques({ title, rows, open }: { title: string; rows: Torque[]; open: (p: number) => void }) {
  if (!rows.length) return null;
  return (
    <>
      <h3>
        {title} <span className="count">{rows.length}</span>
      </h3>
      <ul className="rows">
        {rows.map((t, i) => (
          <li key={i}>
            <b className="val">{torqueValue(t) || '—'}</b>
            <span className="what">
              {t.context && <small>{t.context}</small>}
              {t.text}
            </span>
            <Cite page={t.page} onOpen={() => open(t.page)} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Rows for this car first; rows for other variants stay visible but dimmed. */
function mineFirst<T extends { notThisCar?: string }>(rows: T[]): T[] {
  return [...rows.filter((r) => !r.notThisCar), ...rows.filter((r) => r.notThisCar)];
}

function PartNumbers({ rows, open }: { rows: PartNumberRow[]; open: (p: number) => void }) {
  if (!rows.length) return null;
  const sorted = mineFirst(rows);
  return (
    <>
      <h3>
        Part numbers <span className="count">{rows.length}</span>
      </h3>
      <ul className="rows">
        {sorted.map((r, i) => (
          <li key={i} className={r.notThisCar ? 'other' : ''}>
            <b className="val mono">{r.pn ?? r.oem ?? 'not listed'}</b>
            <span className="what">
              {r.group?.length ? <small>{r.group.join(' › ')}</small> : null}
              {r.name}
              {r.nameInferred && <em> (name taken from the heading)</em>}
              {r.notThisCar && <small className="nf">Not this car: {r.notThisCar}</small>}
              {r.notes && <small>{r.notes}</small>}
            </span>
            <Cite page={r.page} onOpen={() => open(r.page)} />
          </li>
        ))}
      </ul>
      <p className="muted small">As listed in the manual's parts pages; numbers may have been superseded.</p>
    </>
  );
}

function Labor({ rows, open }: { rows: LaborRow[]; open: (p: number) => void }) {
  if (!rows.length) return null;
  return (
    <>
      <h3>
        Labor times <span className="count">{rows.length}</span>
      </h3>
      <ul className="rows">
        {mineFirst(rows).map((r, i) => (
          <li key={i} className={r.notThisCar ? 'other' : ''}>
            <b className="val">{r.standardHours != null ? `${r.standardHours} h` : '—'}</b>
            <span className="what">
              {r.group?.length ? <small>{r.group.join(' › ')}</small> : null}
              {[r.operation, r.item].filter(Boolean).join(' · ')}
              {r.notThisCar && <small className="nf">Not this car: {r.notThisCar}</small>}
            </span>
            <Cite page={r.page} onOpen={() => open(r.page)} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Pages({ pages, open }: { pages: PageRef[]; open: (p: number) => void }) {
  const groups = useMemo(() => {
    const out: { group: string; pages: PageRef[] }[] = [];
    for (const p of pages) {
      const last = out[out.length - 1];
      if (last && last.group === p.group) last.pages.push(p);
      else out.push({ group: p.group, pages: [p] });
    }
    return out;
  }, [pages]);
  const [all, setAll] = useState(false);
  if (!pages.length) return null;
  return (
    <>
      <h3>
        Manual pages <span className="count">{pages.length}</span>
      </h3>
      {groups.map((g) => (
        <div key={g.group} className="pgroup">
          <h4>
            {g.group}
            {g.pages.length > 1 ? ` (${g.pages.length})` : ''}
          </h4>
          <ul className="proc">
            {(all || g.pages.length <= PAGE_CAP ? g.pages : g.pages.slice(0, PAGE_CAP)).map((p) => {
              const rest = p.label === g.group ? p.title ?? g.group : p.label.slice(g.group.length + 3);
              return (
                <li key={p.page}>
                  <PageLink page={p.page} onOpen={() => open(p.page)}>
                    <b>{rest}</b>
                    <small>
                      p. {p.page}
                      {p.images?.length ? ` · ${p.images.length} images` : ''}
                      {p.torques ? ` · ${p.torques} torques` : ''}
                    </small>
                  </PageLink>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {!all && groups.some((g) => g.pages.length > PAGE_CAP) && (
        <button className="more" onClick={() => setAll(true)}>
          Show all {pages.length} pages
        </button>
      )}
    </>
  );
}

function Diagrams({ pages, openImage }: { pages: PageRef[]; openImage: (url: string, page: number) => void }) {
  const [all, setAll] = useState(false);
  const imgs = useMemo(
    () => pages.flatMap((p) => (p.images ?? []).map((url) => ({ url, page: p.page, label: p.label }))),
    [pages],
  );
  if (!imgs.length) return null;
  const shown = all ? imgs : imgs.slice(0, THUMBS);
  return (
    <>
      <h3>
        Diagrams <span className="count">{imgs.length}</span>
      </h3>
      <div className="thumbs">
        {shown.map((im, i) => (
          <button key={`${im.url}:${i}`} onClick={() => openImage(im.url, im.page)} title={`${im.label} · p. ${im.page}`}>
            <img src={im.url} alt={`${im.label}, manual page ${im.page}`} loading="lazy" decoding="async" />
            <small>p. {im.page}</small>
          </button>
        ))}
      </div>
      {imgs.length > THUMBS && (
        <button className="more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${imgs.length}`}
        </button>
      )}
    </>
  );
}

export function PartCard({ data, node }: { data: Hierarchy; node: HNode }) {
  const chain = chainOf(data, node.id);
  const sys = chain[0];
  const parent = chain[chain.length - 2];
  const open = useOpeners(data, node);
  const pages = node.pages ?? [];
  const mentions = node.mentions ?? [];
  // Reference entries and not-fitted equipment have no place on the model.
  const physical = sys.kind !== 'reference' && !node.notFitted;
  const drawnId = drawnFocus(data, node.id);
  const placedIn = drawnId ? data.nodes[drawnId] : null;
  const firstProcedure = pages.find((p) => p.group === 'Service and Repair') ?? null;
  // No procedure page of its own: fall back to the first page with a step that removes this part.
  const removal = mentions.find((m) => m.removal) ?? null;

  return (
    <>
      <h2>
        <i style={{ background: sys.color }} /> {node.name}
      </h2>
      {node.note && <p className="note">{node.note}</p>}
      {node.notFitted && (
        <p className="note nf">
          Not on this car: {node.notFitted}. The manual covers it, so it is kept here to be searchable.
        </p>
      )}

      {physical && (node.location?.text || node.shapes.length === 0) && (
        <>
          <h3>Where it is</h3>
          {node.location?.text ? (
            <p>
              {node.location.text} <SourceBadge source={node.location.source} />
            </p>
          ) : node.shapes.length === 0 ? (
            <p className="muted">
              Part of {parent.name}. It has no placeholder of its own yet, so the 3D view shows{' '}
              {placedIn ? placedIn.name : 'the whole car'}.
            </p>
          ) : null}
        </>
      )}
      <ShapeList node={node} shapes={node.shapes} title="Shown in 3D" />
      {sys.kind !== 'reference' && <OnThisCar data={data} node={node} />}

      {!hasManual(data) && physical && <AddManual short />}
      {node.description && (
        <>
          <h3>What it does</h3>
          <p>
            {node.description.text}…{' '}
            <span className="src manual">
              Manual <PageLink page={node.description.page} onOpen={() => open.page(node.description!.page)} />
            </span>
          </p>
        </>
      )}

      {firstProcedure ? (
        <button className="primary" onClick={() => open.page(firstProcedure.page)}>
          Open procedure · p. {firstProcedure.page}
        </button>
      ) : removal ? (
        <button className="primary" onClick={() => open.page(removal.page, removal.label)}>
          Open removal steps · p. {removal.page}
          <small>{removal.label}</small>
        </button>
      ) : null}

      <Torques title="Torque specs" rows={node.torques ?? []} open={open.page} />
      <Torques title="Torques on related pages" rows={node.relatedTorques ?? []} open={(p) => open.page(p, `Manual p. ${p}`)} />

      {mentions.length > 0 && (
        <>
          <h3>
            Procedures that involve this part <span className="count">{mentions.length}</span>
          </h3>
          <p className="muted small">
            {firstProcedure
              ? 'Other pages that mention this part.'
              : 'This part has no procedure page of its own in the manual; these pages cover it.'}{' '}
            Each excerpt is a step that names the part.
          </p>
          <ul className="proc mentions">
            {mentions.map((m) => (
              <li key={m.page}>
                <PageLink page={m.page} onOpen={() => open.page(m.page, m.label)}>
                  <b>{m.label}</b>
                  <small>
                    p. {m.page} · mentioned {m.count}×
                  </small>
                  <q>{m.snippet}</q>
                </PageLink>
              </li>
            ))}
          </ul>
        </>
      )}

      <PartNumbers rows={node.partNumbers ?? []} open={open.page} />
      <Labor rows={node.labor ?? []} open={open.page} />

      {(node.tools?.length ?? 0) > 0 && (
        <>
          <h3>
            Special tools <span className="count">{node.tools!.length}</span>
          </h3>
          <ul className="rows">
            {node.tools!.map((t) => (
              <li key={t.tool}>
                <b className="val mono">{t.tool}</b>
                <span className="what">{t.text}</span>
                <Cite page={t.page} onOpen={() => open.page(t.page)} />
              </li>
            ))}
          </ul>
        </>
      )}

      {(node.capacities?.length ?? 0) > 0 && (
        <>
          <h3>Fluids and capacities</h3>
          <ul className="rows">
            {node.capacities!.map((c, i) => (
              <li key={i}>
                <span className="what">{c.text}</span>
                <Cite page={c.page} onOpen={() => open.page(c.page)} />
              </li>
            ))}
          </ul>
        </>
      )}

      {(node.textPartNumbers?.length ?? 0) > 0 && (
        <>
          <h3>Part numbers mentioned in procedures</h3>
          <ul className="rows">
            {node.textPartNumbers!.map((t) => (
              <li key={t.pn}>
                <b className="val mono">{t.pn}</b>
                <span className="what">{t.text}</span>
                <Cite page={t.page} onOpen={() => open.page(t.page)} />
              </li>
            ))}
          </ul>
        </>
      )}

      {(node.dtcs?.length ?? 0) > 0 && (
        <>
          <h3>Fault codes on these pages</h3>
          <p className="codes">{node.dtcs!.join(' · ')}</p>
        </>
      )}

      <Diagrams pages={pages} openImage={open.image} />
      <Pages pages={pages} open={open.page} />

      {node.sources && node.sources.length > 0 && (
        <details className="filed">
          <summary>Where the manual files this ({node.sources.length})</summary>
          <ul>
            {node.sources.map((s, i) => (
              <li key={i}>
                {s.section === 'repair' ? 'Repair and Diagnosis' : 'Parts and Labor'} › {s.path.join(' › ')}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
