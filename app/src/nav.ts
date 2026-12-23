// Helpers for walking the hierarchy: which system a node is in, which shapes
// belong to it, and what a click on a shape should open at the current level.
import type { BBox, HNode, Hierarchy, Shape, SystemNode, Vec3 } from './types';

export interface ShapeEntry {
  shape: Shape;
  /** node that owns the shape */
  owner: string;
  /** node ids from the system down to the owner */
  chain: string[];
  /** position among its system's shapes, used for shading */
  index: number;
}

export interface Index {
  bySystem: Record<string, ShapeEntry[]>;
  byShape: Record<string, ShapeEntry>;
  /** ids of nodes that have at least one shape in their subtree */
  drawn: Set<string>;
}

const cache = new WeakMap<Hierarchy, Index>();

export function indexOf(data: Hierarchy): Index {
  let ix = cache.get(data);
  if (ix) return ix;
  ix = { bySystem: {}, byShape: {}, drawn: new Set() };
  for (const sid of data.systems) {
    const list: ShapeEntry[] = [];
    const walk = (id: string, chain: string[]) => {
      const n = data.nodes[id];
      const here = [...chain, id];
      for (const shape of n.shapes) {
        const e: ShapeEntry = { shape, owner: id, chain: here, index: list.length };
        list.push(e);
        ix!.byShape[shape.id] = e;
        here.forEach((x) => ix!.drawn.add(x));
      }
      n.children.forEach((c) => walk(c, here));
    };
    walk(sid, []);
    ix.bySystem[sid] = list;
  }
  cache.set(data, ix);
  return ix;
}

/** Ancestors of a node from its system down to the node itself. */
export function chainOf(data: Hierarchy, id: string | null): HNode[] {
  const out: HNode[] = [];
  let n = id ? data.nodes[id] : undefined;
  while (n && n.kind !== 'car') {
    out.unshift(n);
    n = n.parent ? data.nodes[n.parent] : undefined;
  }
  return out;
}

export function systemOf(data: Hierarchy, id: string): SystemNode {
  return chainOf(data, id)[0] as SystemNode;
}

/**
 * The node the 3D view works from. A part with no placeholder of its own has
 * nothing to show, so the view stays on its nearest ancestor that is drawn.
 */
export function drawnFocus(data: Hierarchy, focus: string | null): string | null {
  const ix = indexOf(data);
  let id = focus;
  while (id && !ix.drawn.has(id)) {
    const parent = data.nodes[id]?.parent ?? null;
    id = parent && parent !== data.root ? parent : null;
  }
  return id;
}

/** Nearest ancestor-or-self with a bounding box, for framing the camera. */
export function frameBox(data: Hierarchy, focus: string): BBox {
  let n: HNode | undefined = data.nodes[focus];
  while (n && !n.bbox) n = n.parent ? data.nodes[n.parent] : undefined;
  return (n?.bbox ?? data.nodes[data.root].bbox)!;
}

export type Target =
  | { kind: 'ghost' }
  /** clicking opens this node (a system, assembly or part below the current level) */
  | { kind: 'node'; id: string }
  /** the shape belongs to the opened node itself and can be selected */
  | { kind: 'shape' };

export function targetOf(entry: ShapeEntry, drawn: string | null): Target {
  if (!drawn) return { kind: 'node', id: entry.chain[0] };
  const i = entry.chain.indexOf(drawn);
  if (i < 0) return { kind: 'ghost' };
  const next = entry.chain[i + 1];
  return next ? { kind: 'node', id: next } : { kind: 'shape' };
}

export function shapeCentre(s: Shape): Vec3 {
  if (s.bbox) {
    return [
      (s.bbox.min[0] + s.bbox.max[0]) / 2,
      (s.bbox.min[1] + s.bbox.max[1]) / 2,
      (s.bbox.min[2] + s.bbox.max[2]) / 2,
    ];
  }
  return s.center ?? s.path?.[0] ?? [0, 0, 0];
}

/** False when the data was built from the car's map alone: page references are then plain text. */
export function hasManual(data: Hierarchy): boolean {
  return data.manualUrlPrefix !== null;
}

export function pageUrl(data: Hierarchy, page: number) {
  return `${data.manualUrlPrefix ?? ''}pages/${page}.html`;
}

export interface LabelItem {
  /** shape id or system id the label is pinned to */
  anchor: string;
  text: string;
  /** node to compare against the hovered node, when the label stands for a child node */
  node?: string;
  shape?: string;
  small: boolean;
}

/** Labels for the level that is open: one per child node, one per own shape. */
export function labelsFor(data: Hierarchy, drawn: string | null): LabelItem[] {
  if (!drawn) {
    // Most systems run the length of the car, so their own centres all fall in the
    // middle. Pin each name to the system's biggest solid part instead.
    return data.systems.map((id) => ({ anchor: systemAnchor(data, id), text: data.nodes[id].name, node: id, small: false }));
  }
  const ix = indexOf(data);
  const out: LabelItem[] = [];
  const node = data.nodes[drawn];
  for (const s of node.shapes) out.push({ anchor: s.id, text: s.label, shape: s.id, small: true });
  for (const cid of node.children) {
    const child = data.nodes[cid];
    if (!ix.drawn.has(cid)) continue;
    const sys = systemOf(data, cid);
    const all = ix.bySystem[sys.id].filter((e) => e.chain.includes(cid));
    if (all.length === 1) {
      out.push({ anchor: all[0].shape.id, text: child.name, node: cid, small: true });
    } else if (child.kind === 'part') {
      for (const e of all) out.push({ anchor: e.shape.id, text: e.shape.label, node: cid, small: true });
    } else {
      const own = all.filter((e) => e.owner === cid);
      for (const e of own.length ? own : all.slice(0, 1)) out.push({ anchor: e.shape.id, text: child.name, node: cid, small: true });
    }
  }
  return out;
}

const volume = (s: Shape) =>
  s.bbox ? Math.max(1, s.bbox.max[0] - s.bbox.min[0]) * Math.max(1, s.bbox.max[1] - s.bbox.min[1]) * Math.max(1, s.bbox.max[2] - s.bbox.min[2]) : 0;

/** The shape a system's name is pinned to at car level: its largest box or cylinder (tubes only if it has nothing else). */
export function systemAnchor(data: Hierarchy, sysId: string): string {
  const entries = indexOf(data).bySystem[sysId];
  const solid = entries.filter((e) => e.shape.type !== 'tube' && e.shape.type !== 'wheel');
  const pool = solid.length ? solid : entries;
  if (!pool.length) return sysId;
  return pool.reduce((best, e) => (volume(e.shape) > volume(best.shape) ? e : best)).shape.id;
}
