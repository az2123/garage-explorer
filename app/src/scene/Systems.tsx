import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore } from '../store';
import type { Hierarchy, Shape, SystemNode } from '../types';
import { drawnFocus, indexOf, shapeCentre, targetOf, type ShapeEntry } from '../nav';
import { MM, toWorld, worldVec } from '../coords';
import { Anchor } from './labels';
import { TINT_COLOR, useCarStatus } from '../status';
import { formGeometry, wheelRim } from './forms';
import { lineGeometry, mechGeometry, tyreGeometry } from './mech';
import { multiTouch, onTap } from './gesture';
import { labelAt } from './labels';

/** Shapes with nothing to report while an overlay is on. */
const NEUTRAL = '#59616d';
/** Weak-point heat: nuisance, costly, engine-out. */
export const HEAT = ['#e8c53a', '#f08c2e', '#e5484d'];

const CLICK_SLOP = 8;
/** Ghosted shapes ignore the pointer; every other shape uses the normal hit test. */
const noHit = () => null;
const hit = THREE.Mesh.prototype.raycast;

function shapeGeometry(s: Shape): THREE.BufferGeometry {
  switch (s.type) {
    case 'box': {
      const formed = formGeometry(s) ?? mechGeometry(s);
      if (formed) return formed;
      const [lx, ly, lz] = s.size ?? [100, 100, 100];
      return new THREE.BoxGeometry(lx * MM, lz * MM, ly * MM);
    }
    case 'wheel':
      return tyreGeometry(s);
    case 'cyl': {
      const formed = formGeometry(s) ?? mechGeometry(s);
      if (formed) return formed;
      const r = (s.radius ?? 50) * MM;
      const g = new THREE.CylinderGeometry(r, r, (s.length ?? 100) * MM, 24);
      const axis = s.axis ?? 'z';
      if (axis === 'x') g.rotateZ(Math.PI / 2);
      else if (axis === 'y') g.rotateX(Math.PI / 2);
      return g;
    }
    case 'tube': {
      const pts = (s.path ?? []).map((p) => worldVec(p));
      return lineGeometry(pts, (s.radius ?? 15) * MM);
    }
  }
}

/** Neighbouring shapes of one system get slightly different shades so they read as separate parts. */
export function shade(hex: string, index: number): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const step = [0, 0.07, -0.07, 0.035, -0.035, 0.105, -0.105][index % 7];
  c.setHSL(hsl.h, hsl.s, Math.min(0.85, Math.max(0.2, hsl.l + step)));
  return `#${c.getHexString()}`;
}

function ShapeMesh({ data, sys, entry, paint }: { data: Hierarchy; sys: SystemNode; entry: ShapeEntry; paint: Record<string, string> | null }) {
  const shape = entry.shape;
  const drawn = useStore((s) => drawnFocus(data, s.focus));
  const exploded = useStore((s) => s.exploded);
  const target = useMemo(() => targetOf(entry, drawn), [entry, drawn]);
  const targetId = target.kind === 'node' ? target.id : null;
  const isHoverNode = useStore((s) => targetId !== null && s.hoverNode === targetId);
  const isHoverShape = useStore((s) => s.hoverShape === shape.id);
  const isSelected = useStore((s) => s.selected === shape.id);
  const anySelected = useStore((s) => s.selected !== null);
  /** true/false while a job or guide picks out shapes at car level; null otherwise */
  const lit = useStore((s) => (s.focus === null && s.highlight.length ? s.highlight.includes(shape.id) : null));

  const group = useRef<THREE.Group>(null);
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  const geometry = useMemo(() => shapeGeometry(shape), [shape]);
  const rim = useMemo(() => (shape.type === 'wheel' ? wheelRim(shape) : null), [shape]);
  useEffect(
    () => () => {
      geometry.dispose();
      rim?.dispose();
    },
    [geometry, rim],
  );

  const ghost = target.kind === 'ghost';
  const own = target.kind === 'shape';
  const centre = useMemo(() => shapeCentre(shape), [shape]);

  // Exploded offset: systems split sideways at car level; inside an opened
  // node each child (and each of the node's own shapes) moves out from its centre.
  const offset = useMemo(() => {
    const o = new THREE.Vector3();
    if (!exploded || ghost) return o;
    if (!drawn) {
      if (Math.abs(centre[1]) > 60) o.z = Math.sign(centre[1]) * sys.explodeLateral * MM;
      return o;
    }
    const origin = data.nodes[drawn].center;
    const from = targetId ? data.nodes[targetId].center : centre;
    if (!origin || !from) return o;
    const d = new THREE.Vector3(from[0] - origin[0], from[2] - origin[2], from[1] - origin[1]);
    const len = d.length();
    if (len > 1) o.copy(d.normalize().multiplyScalar((120 + len * 0.55) * MM));
    return o;
  }, [exploded, ghost, drawn, targetId, centre, sys, data]);

  const hot = own ? isSelected || isHoverShape : isHoverNode;
  const targetOpacity = ghost ? 0.06 : lit === false ? 0.13 : own && anySelected && !isSelected ? 0.4 : 1;
  const targetGlow = isSelected ? 0.55 : lit ? 0.5 : hot ? 0.32 : 0;

  useFrame((_, dt) => {
    const k = 1 - Math.exp(-dt * 7);
    group.current?.position.lerp(offset, k);
    const m = mat.current;
    if (m) {
      m.opacity += (targetOpacity - m.opacity) * k;
      m.emissiveIntensity += (targetGlow - m.emissiveIntensity) * k;
      const solid = m.opacity > 0.97;
      if (m.transparent === solid) {
        m.transparent = !solid;
        m.depthWrite = solid;
        m.needsUpdate = true;
      }
    }
  });

  const own_color = useMemo(() => shape.color ?? shade(sys.color, entry.index), [shape, sys, entry.index]);
  const painted = paint ? paint[shape.id] : undefined;
  const color = paint ? (painted ?? NEUTRAL) : own_color;


  const position: [number, number, number] =
    shape.type === 'tube' ? [0, 0, 0] : toWorld(shape.center ?? [0, 0, 0]);
  const rotation: [number, number, number] = shape.rot
    ? [
        THREE.MathUtils.degToRad(shape.rot[0]),
        THREE.MathUtils.degToRad(shape.rot[1]),
        THREE.MathUtils.degToRad(shape.rot[2]),
      ]
    : [0, 0, 0];

  const handlers = ghost
    ? {}
    : {
        onPointerOver: (e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          // touch has no hover; and none while a two-finger gesture is on
          if (e.pointerType === 'touch' || multiTouch()) return;
          // a label in front of the part has the hover (ui/Labels.tsx)
          if (labelAt(e.clientX, e.clientY)) return;
          useStore.getState().hover(targetId, own ? shape.id : null);
          document.body.style.cursor = 'pointer';
        },
        onPointerOut: (e: ThreeEvent<PointerEvent>) => {
          if (labelAt(e.clientX, e.clientY)) return;
          useStore.getState().hover(null);
          document.body.style.cursor = '';
        },
        onClick: (e: ThreeEvent<MouseEvent>) => {
          // a drag, or the end of a two-finger pinch, pan or trackpad scroll, is not a tap
          if (e.delta > CLICK_SLOP) return;
          e.stopPropagation();
          onTap(() => {
            const st = useStore.getState();
            // A shape picked out by a job or guide opens the part it stands for.
            if (lit) st.open(entry.owner);
            else if (targetId) st.open(targetId);
            else st.select(st.selected === shape.id ? null : shape.id);
          });
        },
      };

  const top = shape.bbox ? shape.bbox.max[2] : centre[2];

  return (
    <group ref={group}>
      <mesh
        geometry={geometry}
        position={position}
        rotation={rotation}
        userData={{ shapeId: shape.id }}
        raycast={ghost ? noHit : hit}
        renderOrder={ghost ? 4 : 1}
        {...handlers}
      >
        <meshStandardMaterial
          ref={mat}
          color={shape.type === 'wheel' && !painted ? '#1b1d20' : color}
          emissive={color}
          emissiveIntensity={0}
          roughness={shape.type === 'wheel' ? 0.9 : 0.55}
          vertexColors={geometry.getAttribute('color') !== undefined}
          metalness={0.15}
        />
      </mesh>
      {rim && !ghost && lit !== false && (
        <mesh geometry={rim} position={position} raycast={() => null}>
          <meshStandardMaterial color="#aeb6c0" roughness={0.45} metalness={0.4} vertexColors />
        </mesh>
      )}
      <Anchor id={shape.id} position={toWorld([centre[0], centre[1], top + 30])} />
    </group>
  );
}

function SystemGroup({ data, sys, paint }: { data: Hierarchy; sys: SystemNode; paint: Record<string, string> | null }) {
  const group = useRef<THREE.Group>(null);
  const apart = useStore((s) => s.exploded && !s.focus);
  const entries = indexOf(data).bySystem[sys.id];
  const target = useMemo(() => (apart ? worldVec(sys.explode) : new THREE.Vector3()), [apart, sys]);
  useFrame((_, dt) => {
    group.current?.position.lerp(target, 1 - Math.exp(-dt * 6));
  });
  return (
    <group ref={group}>
      {entries.map((e) => (
        <ShapeMesh key={e.shape.id} data={data} sys={sys} entry={e} paint={paint} />
      ))}
      {sys.center && sys.bbox && <Anchor id={sys.id} position={toWorld([sys.center[0], sys.center[1], sys.bbox.max[2] + 50])} />}
    </group>
  );
}

export function Systems() {
  const data = useStore((s) => s.data);
  const overlay = useStore((s) => s.overlay);
  const diag = useStore((s) => s.diag);
  const status = useCarStatus();
  const paint = useMemo(() => {
    if (overlay === 'status' && status) {
      return Object.fromEntries(Object.entries(status.byShape).map(([id, v]) => [id, TINT_COLOR[v.tint]]));
    }
    if (overlay === 'weak' && diag) {
      const out: Record<string, string> = {};
      const level: Record<string, number> = {};
      for (const w of diag.weakPoints) {
        for (const id of w.shapes) {
          if ((level[id] ?? 0) >= w.severity) continue;
          level[id] = w.severity;
          out[id] = HEAT[w.severity - 1];
        }
      }
      return out;
    }
    return null;
  }, [overlay, status, diag]);
  if (!data) return null;
  return (
    <>
      {data.systems.map((id) => (
        <SystemGroup key={id} data={data} sys={data.nodes[id] as SystemNode} paint={paint} />
      ))}
    </>
  );
}
