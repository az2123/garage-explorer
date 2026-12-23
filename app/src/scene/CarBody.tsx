import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { useStore } from '../store';
import type { BodyModel, PanelName, Vehicle } from '../types';
import { MM, worldVec } from '../coords';
import { chainOf } from '../nav';
import { buildBody, buildGreenhouse } from './bodyGeometry';
import { ModelBoundary } from './ModelBoundary';
import { carViews } from '../views';

const PANELS: PanelName[] = ['shell', 'hood', 'rearLid', 'frontBumper', 'rearBumper', 'floor'];

function useBodyLook() {
  const bodyMode = useStore((s) => s.bodyMode);
  // Only the system matters here: any node inside the body system counts as "body".
  const focus = useStore((s) => (s.focus && s.data ? chainOf(s.data, s.focus)[0]?.id ?? null : null));
  const theme = useStore((s) => s.theme);
  return useMemo(() => {
    const solid = bodyMode === 'solid';
    const dark = theme === 'dark';
    // With a system opened the shell stays a faint reference, except for the body system itself.
    const opacity = solid ? (focus && focus !== 'body' ? 0.22 : 1) : focus === 'body' ? 0.3 : focus ? 0.07 : 0.15;
    return {
      visible: bodyMode !== 'hidden',
      solid: solid && opacity === 1,
      opacity,
      paint: solid ? '#b9bec4' : dark ? '#9db2c9' : '#5c6b7c',
      line: dark ? '#b9cbe0' : '#3d4a59',
      lineOpacity: solid ? 0.12 : focus && focus !== 'body' ? 0.12 : 0.34,
      glass: dark ? '#a8d4ff' : '#6fa8dc',
      fabric: solid ? '#16181b' : dark ? '#7f8ea0' : '#55616f',
    };
  }, [bodyMode, focus, theme]);
}

function ProceduralBody({ v }: { v: Vehicle }) {
  const preset = useStore((s) => s.preset);
  const look = useBodyLook();
  const panels = useMemo(() => buildBody(v), [v]);
  const edges = useMemo(() => {
    const out = {} as Record<PanelName, THREE.EdgesGeometry>;
    PANELS.forEach((p) => (out[p] = new THREE.EdgesGeometry(panels[p], 38)));
    return out;
  }, [panels]);
  const gh = useMemo(() => buildGreenhouse(v), [v]);
  useEffect(
    () => () => {
      PANELS.forEach((p) => {
        panels[p].dispose();
        edges[p].dispose();
      });
      if (gh) Object.values(gh).forEach((g) => g.dispose());
    },
    [panels, edges, gh],
  );
  // panels this view lifts off
  const hidden = carViews(v)[preset].hide;
  const transparent = !look.solid;

  return (
    <group>
      {PANELS.map((name) =>
        hidden.includes(name) ? null : (
          <group key={name}>
            <mesh geometry={panels[name]} raycast={() => null} renderOrder={5}>
              <meshStandardMaterial
                color={look.paint}
                transparent={transparent}
                opacity={look.opacity}
                depthWrite={!transparent}
                side={THREE.DoubleSide}
                roughness={look.solid ? 0.32 : 0.7}
                metalness={look.solid ? 0.55 : 0}
              />
            </mesh>
            <lineSegments geometry={edges[name]} raycast={() => null} renderOrder={6}>
              <lineBasicMaterial color={look.line} transparent opacity={look.lineOpacity} depthWrite={false} />
            </lineSegments>
          </group>
        ),
      )}
      {gh && (
        <>
          <mesh geometry={gh.windshield} raycast={() => null} renderOrder={7}>
            <meshStandardMaterial
              color={look.glass}
              transparent
              opacity={Math.min(0.22, look.opacity + 0.06)}
              depthWrite={false}
              side={THREE.DoubleSide}
              roughness={0.1}
            />
          </mesh>
          <mesh geometry={gh.frame} raycast={() => null} renderOrder={7}>
            <meshStandardMaterial
              color={look.fabric}
              transparent={transparent}
              opacity={Math.min(1, look.opacity * 2.2)}
              depthWrite={!transparent}
              roughness={0.6}
            />
          </mesh>
        </>
      )}
    </group>
  );
}

/** How the model was fitted; printed to the console and kept on window.bodyFit for checking. */
export interface BodyFit {
  scale: number;
  /** model wheelbase after scaling, mm */
  wheelbase: number;
  /** model track front / rear after scaling (tyre centres), mm */
  trackFront: number;
  trackRear: number;
  /** model axle heights after placing, mm (ours: tyre radius) */
  axleFront: number;
  axleRear: number;
  /** visible model size after scaling, mm */
  length: number;
  width: number;
  height: number;
  /** front and rear of the visible model, car x in mm */
  noseX: number;
  tailX: number;
}

const mats = (m: THREE.Mesh) => (Array.isArray(m.material) ? m.material : [m.material]);

/**
 * A real body shell from vehicle.bodyModel in the car's physical_map.json.
 * fit "wheels": scaled so the model's tyre centres sit on our axles (wheelbase,
 * axle height, centre line); fit "length": scaled to the car's length and
 * centred on it. The model's own wheels can be hidden by material so ours stay
 * clickable. The hierarchy and the system shapes are not touched.
 */
function GlbBody({ v, cfg }: { v: Vehicle; cfg: BodyModel }) {
  const { scene } = useGLTF(cfg.url);
  const chosen = useBodyLook();
  const preset = useStore((s) => s.preset);
  // The model cannot lift off one panel the way the drawn shell does, so views
  // that need a panel gone see through it instead.
  const look = carViews(v)[preset].hide.length && chosen.solid ? { ...chosen, solid: false, opacity: 0.3 } : chosen;
  const model = useMemo(() => {
    const root = scene.clone(true);
    // Own copies of the materials, so repainting and fading never touch the cached original.
    const copies = new Map<THREE.Material, THREE.Material>();
    const own = (m: THREE.Material) => {
      let c = copies.get(m);
      if (!c) {
        c = m.clone();
        c.userData.base = { opacity: m.opacity, transparent: m.transparent };
        if (cfg.paint && m.name === cfg.paint.material && 'color' in c) (c as THREE.MeshStandardMaterial).color.set(cfg.paint.color);
        copies.set(m, c);
      }
      return c;
    };
    const wheels: THREE.Mesh[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
      mesh.raycast = () => null;
      const names = mats(mesh).map((m) => m.name);
      if (names.some((n) => cfg.wheelMaterials?.includes(n))) wheels.push(mesh);
      if (names.some((n) => cfg.hideMaterials?.includes(n))) mesh.visible = false;
    });
    root.rotation.y = THREE.MathUtils.degToRad(cfg.yawDeg ?? 0);
    root.updateMatrixWorld(true);

    const visibleBox = () => {
      const box = new THREE.Box3();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.visible) box.expandByObject(mesh);
      });
      return box;
    };
    const holder = new THREE.Group();
    holder.add(root);
    let fit: BodyFit | null = null;

    if (cfg.fit === 'wheels' && wheels.length >= 4) {
      const centres = wheels.map((w) => new THREE.Box3().setFromObject(w).getCenter(new THREE.Vector3()));
      const midX = centres.reduce((a, c) => a + c.x, 0) / centres.length;
      // Scene +X is rearward, so the front axle has the smaller x.
      const front = centres.filter((c) => c.x < midX);
      const rear = centres.filter((c) => c.x >= midX);
      const avg = (l: THREE.Vector3[]) => l.reduce((a, c) => a.add(c), new THREE.Vector3()).multiplyScalar(1 / l.length);
      const f = avg(front);
      const r = avg(rear);
      const spread = (l: THREE.Vector3[]) => Math.max(...l.map((c) => c.z)) - Math.min(...l.map((c) => c.z));
      const scale = (v.wheelbase * MM) / Math.max(r.x - f.x, 1e-9);
      const axleY = (f.y + r.y) / 2;
      const ourAxle = ((v.frontTyreRadius + v.rearTyreRadius) / 2) * MM;
      holder.scale.setScalar(scale);
      holder.position.set(-f.x * scale, ourAxle - axleY * scale, -((f.z + r.z) / 2) * scale);
      const box = visibleBox();
      const size = box.getSize(new THREE.Vector3());
      fit = {
        scale,
        wheelbase: Math.round(((r.x - f.x) * scale) / MM),
        trackFront: Math.round((spread(front) * scale) / MM),
        trackRear: Math.round((spread(rear) * scale) / MM),
        axleFront: Math.round((ourAxle + (f.y - axleY) * scale) / MM),
        axleRear: Math.round((ourAxle + (r.y - axleY) * scale) / MM),
        length: Math.round((size.x * scale) / MM),
        width: Math.round((size.z * scale) / MM),
        height: Math.round((size.y * scale) / MM),
        noseX: Math.round((box.min.x * scale + holder.position.x) / MM),
        tailX: Math.round((box.max.x * scale + holder.position.x) / MM),
      };
    } else {
      const box = visibleBox();
      const size = box.getSize(new THREE.Vector3());
      const scale = (v.length * MM) / Math.max(size.x, 1e-6);
      holder.scale.setScalar(scale);
      const c = box.getCenter(new THREE.Vector3());
      const midX = ((v.wheelbase + v.rearOverhang - v.frontOverhang) / 2) * MM;
      holder.position.set(midX - c.x * scale, -box.min.y * scale, -c.z * scale);
    }
    if (cfg.offset) {
      const [ox, oy, oz] = cfg.offset;
      holder.position.add(new THREE.Vector3(ox * MM, oz * MM, oy * MM));
    }
    if (fit) {
      (window as unknown as { bodyFit: BodyFit }).bodyFit = fit;
      console.info('Body model fitted to the axles:', fit);
    }
    return holder;
  }, [scene, v, cfg]);

  useEffect(() => {
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mats(mesh).forEach((m) => {
        const base = m.userData.base as { opacity: number; transparent: boolean };
        // silver while solid, the darker tint while see-through
        if (cfg.paint && m.name === cfg.paint.material && 'color' in m)
          (m as THREE.MeshStandardMaterial).color.set(look.solid ? (cfg.paint.solidColor ?? cfg.paint.color) : cfg.paint.color);
        if (look.solid) {
          m.transparent = base.transparent;
          m.opacity = base.opacity;
          m.depthWrite = !base.transparent;
        } else {
          m.transparent = true;
          m.opacity = Math.min(1, base.opacity * look.opacity * (base.transparent ? 1 : 1.6));
          m.depthWrite = false;
        }
        m.needsUpdate = true;
      });
      mesh.renderOrder = look.solid ? 0 : 5;
    });
  }, [model, look.solid, look.opacity, cfg]);
  useEffect(
    () => () =>
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) mats(mesh).forEach((m) => m.dispose());
      }),
    [model],
  );
  return <primitive object={model} />;
}

export function CarBody({ v }: { v: Vehicle }) {
  const look = useBodyLook();
  const group = useRef<THREE.Group>(null);
  const lift = useStore((s) => (s.exploded && !s.focus ? s.data?.nodes.body?.explode : undefined));
  const target = useMemo(() => (lift ? worldVec(lift) : new THREE.Vector3()), [lift]);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const k = 1 - Math.exp(-dt * 6);
    g.position.lerp(target, k);
  });
  const source = useStore((s) => s.bodySource);
  const model = v.bodyModel;
  if (!look.visible) return null;
  return (
    <group ref={group}>
      {model?.url && source === 'model' ? (
        <ModelBoundary key={model.url} name={`Body model ${model.url}`} fallback={<ProceduralBody v={v} />}>
          <Suspense fallback={<ProceduralBody v={v} />}>
            <GlbBody v={v} cfg={model} />
          </Suspense>
        </ModelBoundary>
      ) : (
        <ProceduralBody v={v} />
      )}
    </group>
  );
}
