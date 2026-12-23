// Leader-line labels. The label text lives in the normal DOM (ui/Labels.tsx);
// this file keeps a registry of 3D anchor points and moves each DOM label to
// its anchor every frame. No fonts or network needed.
import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

export const anchors = new Map<string, THREE.Object3D>();
export const LABEL_LAYER_ID = 'label-layer';

/** An invisible point that a DOM label with the same id follows. */
export function Anchor({ id, position }: { id: string; position: [number, number, number] }) {
  return (
    <object3D
      position={position}
      ref={(o) => {
        if (o) anchors.set(id, o);
        else anchors.delete(id);
      }}
    />
  );
}

/** The visible label under a screen point, if any (ui/Labels.tsx makes labels clickable with it). */
export function labelAt(x: number, y: number): HTMLElement | null {
  const layer = document.getElementById(LABEL_LAYER_ID);
  if (!layer) return null;
  // last first: hot labels are drawn last, on top
  const els = Array.from(layer.children).reverse() as HTMLElement[];
  for (const el of els) {
    if (el.style.visibility === 'hidden') continue;
    const r = el.firstElementChild?.getBoundingClientRect();
    if (r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el;
  }
  return null;
}

const LEADER = 16;
const GAP = 3;
/** Text-box size of each label element, measured once (a label's text never changes). */
const boxSize = new WeakMap<HTMLElement, { w: number; h: number }>();

/**
 * Moves every DOM label to its anchor each frame. Labels that would cover one
 * another are lifted on a longer leader line until they are clear, so every
 * name stays readable; the hovered or selected one keeps its place.
 */
export function LabelProjector() {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    const layer = document.getElementById(LABEL_LAYER_ID);
    if (!layer) return;
    const items: { el: HTMLElement; x: number; y: number; w: number; h: number; hot: boolean }[] = [];
    for (const el of Array.from(layer.children) as HTMLElement[]) {
      const a = anchors.get(el.dataset.anchor ?? '');
      if (!a) {
        el.style.visibility = 'hidden';
        continue;
      }
      a.getWorldPosition(v).project(camera);
      if (v.z > 1 || v.z < -1) {
        el.style.visibility = 'hidden';
        continue;
      }
      let box = boxSize.get(el);
      const text = el.firstElementChild as HTMLElement | null;
      if (!box && text && text.offsetWidth) {
        box = { w: text.offsetWidth, h: text.offsetHeight };
        boxSize.set(el, box);
      }
      items.push({
        el,
        x: (v.x * 0.5 + 0.5) * size.width,
        y: (-v.y * 0.5 + 0.5) * size.height,
        w: box?.w ?? 0,
        h: box?.h ?? 0,
        hot: el.classList.contains('hot'),
      });
    }
    // Hot labels first, then from the bottom of the view up: each later label climbs above those already placed.
    items.sort((p, q) => Number(q.hot) - Number(p.hot) || q.y - p.y);
    const placed: { l: number; r: number; t: number; b: number }[] = [];
    for (const it of items) {
      let lift = 0;
      const l = it.x - it.w / 2 - GAP;
      const r = it.x + it.w / 2 + GAP;
      for (let tries = 0; tries < 40 && it.w; tries++) {
        const b = it.y - LEADER - lift;
        const t = b - it.h;
        const hit = placed.find((o) => l < o.r && r > o.l && t - GAP < o.b && b + GAP > o.t);
        if (!hit) break;
        lift = it.y - LEADER - (hit.t - GAP);
      }
      const b = it.y - LEADER - lift;
      placed.push({ l, r, t: b - it.h, b });
      it.el.style.setProperty('--lift', `${lift.toFixed(0)}px`);
      it.el.style.transform = `translate(${it.x.toFixed(1)}px, ${it.y.toFixed(1)}px) translate(-50%, -100%)`;
      it.el.style.visibility = 'visible';
    }
  });
  return null;
}

function textTexture(main: string, sub: string | undefined, color: string, subColor: string) {
  const w = 512;
  const h = sub ? 176 : 112;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.font = '700 76px system-ui, "Segoe UI", sans-serif';
  if ('letterSpacing' in g) (g as unknown as { letterSpacing: string }).letterSpacing = '10px';
  g.fillText(main, w / 2, 56);
  if (sub) {
    if ('letterSpacing' in g) (g as unknown as { letterSpacing: string }).letterSpacing = '0px';
    g.fillStyle = subColor;
    g.font = '500 50px system-ui, "Segoe UI", sans-serif';
    g.fillText(sub, w / 2, 134);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return { texture: t, aspect: w / h };
}

/** Billboard text anchored in the scene at a constant on-screen size (height is a fraction of the view). */
export function TextSprite({
  position,
  main,
  sub,
  height = 0.025,
  color,
  subColor,
}: {
  position: [number, number, number];
  main: string;
  sub?: string;
  height?: number;
  color: string;
  subColor: string;
}) {
  const { texture, aspect } = useMemo(() => textTexture(main, sub, color, subColor), [main, sub, color, subColor]);
  useEffect(() => () => texture.dispose(), [texture]);
  // Constant on-screen size; smaller on narrow (portrait) screens so the markers stay in view.
  const aspect2 = useThree((st) => st.size.width / Math.max(1, st.size.height));
  const hgt = (sub ? height * 1.55 : height) * Math.min(1, Math.max(0.5, aspect2 * 1.1));
  return (
    <sprite position={position} scale={[hgt * aspect, hgt, 1]} raycast={() => null} renderOrder={8}>
      <spriteMaterial map={texture} transparent depthWrite={false} sizeAttenuation={false} />
    </sprite>
  );
}
