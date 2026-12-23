import * as THREE from 'three';
import type { BBox, Vec3 } from './types';

/** Car millimetres to scene metres. */
export const MM = 0.001;

/**
 * Car axes (x rearward, y left, z up) to three.js scene axes.
 * Scene: +X = rear of the car, +Y = up, +Z = the car's left (driver) side.
 */
export function toWorld(p: Vec3): [number, number, number] {
  return [p[0] * MM, p[2] * MM, p[1] * MM];
}

export function worldVec(p: Vec3, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(p[0] * MM, p[2] * MM, p[1] * MM);
}

export function bboxSphere(b: BBox, pad = 1.1): THREE.Sphere {
  const min = worldVec(b.min);
  const max = worldVec(b.max);
  const box = new THREE.Box3().setFromPoints([min, max]);
  const s = new THREE.Sphere();
  box.getBoundingSphere(s);
  s.radius *= pad;
  return s;
}

export function sphereMm(center: Vec3, radius: number): THREE.Sphere {
  return new THREE.Sphere(worldVec(center), radius * MM);
}
