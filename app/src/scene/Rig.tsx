import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { CameraControls } from '@react-three/drei';
import type CameraControlsImpl from 'camera-controls';
import * as THREE from 'three';
import { useStore } from '../store';
import { bboxSphere, sphereMm } from '../coords';
import type { BBox } from '../types';
import { frameBox, indexOf } from '../nav';
import { carViews } from '../views';

export function Rig() {
  const controls = useRef<CameraControlsImpl>(null);
  const data = useStore((s) => s.data);
  const focus = useStore((s) => s.focus);
  const exploded = useStore((s) => s.exploded);
  const preset = useStore((s) => s.preset);
  const nonce = useStore((s) => s.presetNonce);
  /** shapes a job or guide picks out at car level; the camera frames them */
  const highlight = useStore((s) => (s.focus === null ? s.highlight.join('|') : ''));
  const { camera, scene, size } = useThree();
  const ready = useRef(false);

  const carSphere = useMemo(() => {
    if (!data) return new THREE.Sphere(new THREE.Vector3(), 3);
    const v = data.vehicle;
    return sphereMm([(v.wheelbase + v.rearOverhang - v.frontOverhang) / 2, 0, v.height * 0.42], v.length * 0.56);
  }, [data]);

  const frame = useCallback(
    (animate: boolean) => {
      const c = controls.current;
      if (!c || !data) return;
      let sphere: THREE.Sphere;
      if (focus) {
        sphere = bboxSphere(frameBox(data, focus), exploded ? 1.9 : 1.25);
        sphere.radius = Math.max(sphere.radius, 0.4);
      } else if (exploded) {
        sphere = carSphere.clone();
        sphere.radius *= 1.75;
      } else if (highlight) {
        const ix = indexOf(data).byShape;
        const box: BBox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
        for (const id of highlight.split('|')) {
          const b = ix[id]?.shape.bbox;
          if (!b) continue;
          for (let i = 0; i < 3; i++) {
            box.min[i] = Math.min(box.min[i], b.min[i]);
            box.max[i] = Math.max(box.max[i], b.max[i]);
          }
        }
        sphere = Number.isFinite(box.min[0]) ? bboxSphere(box, 1.5) : carSphere;
        sphere.radius = Math.min(Math.max(sphere.radius, 0.55), carSphere.radius);
      } else {
        const region = carViews(data.vehicle)[preset].region;
        sphere = region ? sphereMm(region.center, region.radius) : carSphere;
      }
      const dist = c.getDistanceToFitSphere(sphere.radius);
      if (!Number.isFinite(dist)) return;
      void c.moveTo(sphere.center.x, sphere.center.y, sphere.center.z, animate);
      void c.dollyTo(dist, animate);
    },
    [data, focus, exploded, preset, carSphere, highlight],
  );

  const rotate = useCallback(
    (animate: boolean) => {
      const c = controls.current;
      if (!c || !data) return;
      const p = carViews(data.vehicle)[preset];
      // Take the short way round.
      const turn = Math.PI * 2;
      const az = p.azimuth + turn * Math.round((c.azimuthAngle - p.azimuth) / turn);
      void c.rotateTo(az, p.polar, animate);
    },
    [data, preset],
  );

  // Frame the car once the canvas has a real size, then re-frame whenever the
  // level, the explode state, the preset or the viewport changes.
  const lastNonce = useRef(nonce);
  useEffect(() => {
    if (!data || !controls.current || size.width < 2 || size.height < 2) return;
    if (!ready.current) {
      ready.current = true;
      lastNonce.current = nonce;
      rotate(false);
      frame(false);
      return;
    }
    if (lastNonce.current !== nonce) {
      lastNonce.current = nonce;
      rotate(true);
    }
    frame(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, nonce, focus, exploded, highlight, size.width, size.height]);

  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { rig: unknown }).rig = { controls: controls.current, camera, scene };
  });

  return (
    <CameraControls
      ref={controls}
      makeDefault
      minDistance={0.25}
      maxDistance={30}
      smoothTime={0.28}
      draggingSmoothTime={0.08}
    />
  );
}
