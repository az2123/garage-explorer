import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useStore } from '../store';
import { LABEL_LAYER_ID, labelAt } from '../scene/labels';
import { shade } from '../scene/Systems';
import { onTap } from '../scene/gesture';
import { chainOf, drawnFocus, indexOf, labelsFor, type LabelItem } from '../nav';
import type { Hierarchy, SystemNode } from '../types';

/** The colour a label is drawn in: its system's, or the shade its part is drawn in. */
function labelColor(data: Hierarchy, it: LabelItem): string {
  const node = it.node ? data.nodes[it.node] : null;
  if (node?.kind === 'system') return (node as SystemNode).color;
  const e = indexOf(data).byShape[it.shape ?? it.anchor];
  if (e) {
    const sys = data.nodes[e.chain[0]] as SystemNode;
    return e.shape.color ?? shade(sys.color, e.index);
  }
  const sys = chainOf(data, it.node ?? null)[0] as SystemNode | undefined;
  return sys?.color ?? '#59616d';
}

/** Dark or light text, whichever reads on the label colour. */
function inkOn(hex: string): string {
  const c = new THREE.Color(hex);
  return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b > 0.6 ? '#14181d' : '#ffffff';
}

/**
 * Labels act like the part they name: hover highlights it, a tap or click
 * opens it. The label layer itself lets pointer events through (so a drag
 * that starts on a label still turns the camera); clicks and hovers are
 * matched to labels by position instead.
 */
function useLabelPointer() {
  useEffect(() => {
    let over: HTMLElement | null = null;
    const inStage = (e: Event) => e.target instanceof Element && e.target.closest('.stage') !== null;
    const act = (el: HTMLElement) => {
      const st = useStore.getState();
      const { node, shape } = el.dataset;
      if (node) st.open(node);
      else if (shape) st.select(st.selected === shape ? null : shape);
    };
    const onClick = (e: MouseEvent) => {
      if (!inStage(e)) return;
      const el = labelAt(e.clientX, e.clientY);
      if (!el) return;
      // the label wins over the part behind it
      e.stopPropagation();
      onTap(() => act(el));
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const el = inStage(e) ? labelAt(e.clientX, e.clientY) : null;
      if (el === over) return;
      over = el;
      // after the 3D view's own hover handling for this move
      window.setTimeout(() => {
        const st = useStore.getState();
        if (el) {
          st.hover(el.dataset.node ?? null, el.dataset.shape ?? null);
          document.body.style.cursor = 'pointer';
        } else {
          st.hover(null);
          document.body.style.cursor = '';
        }
      }, 0);
    };
    window.addEventListener('click', onClick, true);
    window.addEventListener('pointermove', onMove, true);
    return () => {
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('pointermove', onMove, true);
    };
  }, []);
}

/** Which labels are on screen is decided here; scene/labels.tsx moves them. */
export function Labels() {
  const data = useStore((s) => s.data)!;
  const focus = useStore((s) => s.focus);
  const labels = useStore((s) => s.labels);
  const hoverNode = useStore((s) => s.hoverNode);
  const hoverShape = useStore((s) => s.hoverShape);
  const selected = useStore((s) => s.selected);
  const highlight = useStore((s) => s.highlight);
  useLabelPointer();

  const drawn = drawnFocus(data, focus);
  const all = useMemo(() => labelsFor(data, drawn), [data, drawn]);
  // Shapes picked out by a job or guide are always named, at car level too.
  const picked = useMemo<LabelItem[]>(() => {
    // A whole job lights up too many parts to name at once; labels come in as a step is opened.
    if (drawn || !highlight.length || highlight.length > 9) return [];
    const ix = indexOf(data).byShape;
    return highlight
      .filter((id) => ix[id])
      .map((id) => ({ anchor: id, text: ix[id].shape.label, shape: id, small: true }));
  }, [data, drawn, highlight]);
  const pickedItems = picked.map((it) => ({ ...it, hot: hoverShape === it.shape, show: true }));
  const items = (picked.length ? [] : all)
    .map((it) => {
      const hot = it.node ? hoverNode === it.node : selected === it.shape || hoverShape === it.shape;
      // Every system, assembly and part that is drawn at this level is named while Labels is on.
      const base = labels;
      return { ...it, hot, show: hot || base };
    })
    .concat(pickedItems)
    .filter((it) => it.show)
    // Hot labels last so they sit on top.
    .sort((a, b) => Number(a.hot) - Number(b.hot));

  return (
    <div id={LABEL_LAYER_ID} className="labels" aria-hidden="true">
      {items.map((it) => {
        const color = labelColor(data, it);
        return (
          <div
            key={`${it.anchor}:${it.text}`}
            data-anchor={it.anchor}
            data-node={it.node}
            data-shape={it.node ? undefined : it.shape}
            className={`leader ${it.hot ? 'hot' : ''} ${it.small ? 'small' : ''}`}
            style={{ visibility: 'hidden', '--lc': color, '--lt': inkOn(color) } as React.CSSProperties}
          >
            <span>{it.text}</span>
          </div>
        );
      })}
    </div>
  );
}
