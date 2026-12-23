import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { search, type Hit } from '../search';
import { hasManual } from '../nav';
import { matchSymptoms } from './Diagnose';

const KIND_LABEL: Record<Hit['kind'], string> = {
  part: 'Part',
  group: 'Group',
  shape: 'In 3D',
  pn: 'Part no.',
  tool: 'Tool',
  dtc: 'Fault code',
  guide: 'Guide',
};

/** Full-screen search: part names, part numbers, special tools and fault codes. */
export function Search() {
  const data = useStore((s) => s.data)!;
  const open = useStore((s) => s.searching);
  const setSearching = useStore((s) => s.setSearching);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const diag = useStore((s) => s.diag);
  const car = useStore((s) => s.car);
  const manual = hasManual(data);
  // Jobs, open issues and symptoms come first; they open a guide rather than a part.
  const guides = useMemo<Hit[]>(() => {
    const query = q.trim().toLowerCase();
    if (!open || query.length < 3) return [];
    const out: Hit[] = [];
    const mk = (label: string, sub: string, task: string): Hit => ({ kind: 'guide', label, sub, node: task, text: '' });
    if (car && /servic|decem|checklist|plan/.test(query)) out.push(mk(car.plan.title.replace(/ plan$/i, ''), 'Service checklist', 'plan'));
    if (car && /wheel|tire|tyre|pressure|lug|spacer/.test(query)) out.push(mk('Wheels and tires', 'Both wheel sets, pressures, wheel-bolt procedure', 'wheels'));
    for (const s of matchSymptoms(diag?.symptoms ?? [], query).slice(0, 4)) {
      out.push(mk(s.title, s.issue ? 'Open issue · guided checks' : 'Symptom · candidate parts', s.issue ? `issue:${s.issue}` : `symptom:${s.id}`));
    }
    return out;
  }, [q, open, diag, car]);
  const hits = useMemo(() => (open ? [...guides, ...search(data, q)] : []), [data, q, open, guides]);

  useEffect(() => {
    if (open) {
      setActive(0);
      // Wait a tick so the key that opened the box ("/") is not typed into it.
      const t = setTimeout(() => input.current?.select(), 0);
      return () => clearTimeout(t);
    }
  }, [open]);
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const go = (h: Hit) => {
    const st = useStore.getState();
    setSearching(false);
    if (h.kind === 'guide') {
      const [kind, id] = h.node.split(':');
      if (kind === 'plan') st.openTask({ kind: 'plan' });
      else if (kind === 'wheels') st.openTask({ kind: 'wheels' });
      else if (kind === 'issue') st.openTask({ kind: 'issue', id });
      else st.openTask({ kind: 'symptom', id });
      return;
    }
    // A bare fault code opens in the diagnose view: description, listed causes, parts and the chart.
    if (h.kind === 'dtc' && st.diag?.dtcs[h.label]) {
      st.openTask({ kind: 'dtc', code: h.label });
      return;
    }
    st.open(h.node);
    if (h.shape) st.select(h.shape);
  };

  return (
    <div className="search" role="dialog" aria-modal="true" aria-label="Search" onClick={(e) => e.target === e.currentTarget && setSearching(false)}>
      <div className="sbox">
        <div className="srow">
          <input
            ref={input}
            type="search"
            value={q}
            placeholder={manual ? 'Part, part number, fault code or symptom' : 'Part or symptom'}
            aria-label={manual ? 'Search parts, part numbers, fault codes and symptoms' : 'Search parts and symptoms'}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(hits.length - 1, a + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === 'Enter' && hits[active]) {
                e.preventDefault();
                go(hits[active]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setSearching(false);
              }
            }}
          />
          <button className="vbtn" onClick={() => setSearching(false)}>
            Close
          </button>
        </div>
        {q.trim().length < 2 ? (
          manual ? (
            <p className="shint">
              Try <b>tensioner</b>, <b>996.105.186.01</b>, <b>P0016</b> or a special-tool number like <b>9686</b>.
            </p>
          ) : (
            <p className="shint">
              Try a part such as <b>tensioner</b>, or a symptom. Part numbers and fault codes are searchable once a service manual is added.
            </p>
          )
        ) : hits.length === 0 ? (
          <p className="shint">Nothing found for “{q}”.</p>
        ) : (
          <ul ref={list} role="listbox" aria-label="Results">
            {hits.map((h, i) => (
              <li key={`${h.kind}:${h.node}:${h.shape ?? ''}:${h.label}`} role="option" aria-selected={i === active}>
                <button className={i === active ? 'on' : ''} onClick={() => go(h)} onPointerEnter={() => setActive(i)}>
                  <span className={`k k-${h.kind}`}>{KIND_LABEL[h.kind]}</span>
                  <span className="t">
                    <b>{h.label}</b>
                    <small>{h.sub}</small>
                    {h.notFitted && <small className="nf">Not on this car: {h.notFitted}</small>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
