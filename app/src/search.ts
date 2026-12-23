// Search over everything in the hierarchy: part and assembly names, the plain
// labels of the 3D placeholders, part numbers, special-tool numbers and fault
// codes. The index is built once in the browser from hierarchy.json.
import type { Hierarchy } from './types';
import { chainOf } from './nav';

export type HitKind = 'part' | 'group' | 'shape' | 'pn' | 'tool' | 'dtc' | 'guide';

export interface Hit {
  kind: HitKind;
  /** main line */
  label: string;
  /** context line */
  sub: string;
  /** node to open; for a guide, the task ("plan", "issue:<id>", "symptom:<id>") */
  node: string;
  shape?: string;
  /** manual page to open as well */
  page?: number;
  notFitted?: string;
  /** lower-case text the query is matched against */
  text: string;
  /** digits only, for part numbers */
  digits?: string;
}

const cache = new WeakMap<Hierarchy, Hit[]>();
const digitsOf = (s: string) => s.replace(/\D/g, '');

export function buildIndex(data: Hierarchy): Hit[] {
  const hit = cache.get(data);
  if (hit) return hit;
  const out: Hit[] = [];
  const trail = (id: string) =>
    chainOf(data, id)
      .slice(0, -1)
      .map((n) => n.name)
      .join(' › ');
  const dtcParts = new Map<string, string[]>();

  for (const n of Object.values(data.nodes)) {
    if (n.kind === 'car') continue;
    const where = trail(n.id);
    const nf = n.notFitted;
    out.push({
      kind: n.kind === 'part' ? 'part' : 'group',
      label: n.name,
      sub: where || (n.kind === 'reference' ? 'Reference' : 'System'),
      node: n.id,
      notFitted: nf,
      text: `${n.name} ${n.summary ?? ''}`.toLowerCase(),
    });
    for (const s of n.shapes) {
      if (s.label.toLowerCase() === n.name.toLowerCase()) continue;
      out.push({
        kind: 'shape',
        label: s.label,
        sub: [where, n.name].filter(Boolean).join(' › '),
        node: n.id,
        shape: s.id,
        text: `${s.label} ${s.where ?? ''} ${s.aftermarket ?? ''}`.toLowerCase(),
      });
    }
    if (n.kind !== 'part') continue;
    const seen = new Set<string>();
    for (const r of n.partNumbers ?? []) {
      const pn = r.pn ?? r.oem;
      if (!pn || seen.has(pn)) continue;
      seen.add(pn);
      const what = [...(r.group ?? []), r.name].filter(Boolean).join(' › ');
      out.push({
        kind: 'pn',
        label: pn,
        sub: `${n.name}${what ? ` · ${what}` : ''}`,
        node: n.id,
        page: r.page,
        notFitted: nf ?? r.notThisCar,
        text: `${pn} ${what} ${n.name}`.toLowerCase(),
        digits: digitsOf(pn),
      });
    }
    for (const r of n.textPartNumbers ?? []) {
      if (seen.has(r.pn)) continue;
      seen.add(r.pn);
      out.push({
        kind: 'pn',
        label: r.pn,
        sub: `${n.name} · mentioned in a procedure`,
        node: n.id,
        page: r.page,
        notFitted: nf,
        text: `${r.pn} ${n.name}`.toLowerCase(),
        digits: digitsOf(r.pn),
      });
    }
    for (const t of n.tools ?? []) {
      out.push({
        kind: 'tool',
        label: `Special tool ${t.tool}`,
        sub: `${n.name} · ${t.text.slice(0, 90)}`,
        node: n.id,
        page: t.page,
        notFitted: nf,
        text: `tool ${t.tool}`.toLowerCase(),
        digits: digitsOf(t.tool),
      });
    }
    // A part that lists dozens of codes is a general table, not a part the code points at.
    if (chainOf(data, n.id)[0]?.kind !== 'reference' && (n.dtcs?.length ?? 0) <= 12) {
      for (const code of n.dtcs ?? []) {
        const list = dtcParts.get(code) ?? [];
        list.push(n.id);
        dtcParts.set(code, list);
      }
    }
  }

  for (const [code, d] of Object.entries(data.dtcs ?? {})) {
    const parts = (dtcParts.get(code) ?? []).map((id) => data.nodes[id].name);
    out.push({
      kind: 'dtc',
      label: code,
      sub: `Fault code chart · p. ${d.page}${parts.length ? ` · also on: ${parts.slice(0, 4).join(', ')}` : ''}`,
      node: d.part ?? data.reference ?? data.systems[0],
      page: d.page,
      text: code.toLowerCase(),
    });
    for (const id of dtcParts.get(code) ?? []) {
      out.push({
        kind: 'dtc',
        label: `${code} · ${data.nodes[id].name}`,
        sub: `${trail(id)} · the code appears on this part's pages`,
        node: id,
        notFitted: data.nodes[id].notFitted,
        text: code.toLowerCase(),
      });
    }
  }
  cache.set(data, out);
  return out;
}

const ORDER: Record<HitKind, number> = { guide: 0, dtc: 0, pn: 1, part: 2, shape: 3, group: 4, tool: 5 };

export function search(data: Hierarchy, query: string, limit = 60): Hit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const index = buildIndex(data);
  const tokens = q.split(/\s+/);
  const qDigits = digitsOf(q);
  const numeric = qDigits.length >= 3 && /^[\d.\s-]+$/.test(q);
  const code = /^[pbcu][0-9a-f]{1,4}$/.test(q);
  const scored: { h: Hit; score: number }[] = [];
  for (const h of index) {
    let score = -1;
    if (code) {
      if (h.kind === 'dtc' && h.text.startsWith(q)) score = h.text === q ? 0 : 1;
    } else if (numeric) {
      if (h.digits && h.digits.includes(qDigits)) score = h.digits.startsWith(qDigits) ? 0 : 2;
    } else if (tokens.every((t) => h.text.includes(t))) {
      const name = h.label.toLowerCase();
      score = name === q ? 0 : name.startsWith(q) ? 1 : new RegExp(`\\b${escapeRe(tokens[0])}`).test(name) ? 2 : name.includes(tokens[0]) ? 3 : 4;
    }
    if (score < 0) continue;
    scored.push({ h, score: score * 10 + ORDER[h.kind] + (h.notFitted ? 100 : 0) });
  }
  scored.sort((a, b) => a.score - b.score || a.h.label.length - b.h.label.length || a.h.label.localeCompare(b.h.label));
  return scored.slice(0, limit).map((s) => s.h);
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
