// General-purpose shaped stand-ins for the mechanical and electrical parts:
// control units, pumps, heat exchangers, brakes, hubs, shafts, the gearbox,
// engine pieces, tanks, exhaust parts, cabin controls and the like, plus the
// tyres and the end fittings on pipes and lines. They are generic car shapes,
// not measured parts of any one car; the few that differ from car to car take
// their numbers from the car folder (shapes.json, see CarShapes in
// carIdentity.ts) and have a plain default.
//
// Same conventions as forms.ts: each form is drawn inside its shape's own box
// (or cylinder: radius, length, axis), so bounding boxes, picking and labels
// are unchanged. Local axes: X = car x (rearward), Y = car z (up), Z = car y
// (toward the left). Millimetres, scaled to scene metres at the end. Shades
// multiply the shape's colour (1 = as is, lower = darker).
import * as THREE from 'three';
import type { Shape } from '../types';
import { MM } from '../coords';
import { CAR } from '../carIdentity';
import { beam, block, merge, sm, type Part, type UVW } from './forms';

type V3 = [number, number, number];
/** A local axis: 0 = X (rearward), 1 = Y (up), 2 = Z (left). */
type Ax = 0 | 1 | 2;
const UNIT = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- toolkit

/** Turn a geometry built along +Y so that +Y points along axis `a`. */
function toAxis(g: THREE.BufferGeometry, a: Ax): THREE.BufferGeometry {
  if (a === 0) g.rotateZ(-Math.PI / 2);
  else if (a === 2) g.rotateX(Math.PI / 2);
  return g;
}

function at(g: THREE.BufferGeometry, p: V3): THREE.BufferGeometry {
  g.translate(p[0], p[1], p[2]);
  return g;
}

/** Cylinder along axis `a` from `from` to `to` (radius r, `rTo` at the `to` end), offset by p. */
function cyl(a: Ax, r: number, from: number, to: number, p: V3 = [0, 0, 0], seg = 24, rTo = r): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTo, r, Math.max(0.5, to - from), seg);
  g.translate(0, (from + to) / 2, 0);
  return at(toAxis(g, a), p);
}

/** Surface of revolution about axis `a` from a [radius, along] profile, offset by p. */
function lathe(a: Ax, pts: [number, number][], p: V3 = [0, 0, 0], seg = 36): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.01), y)),
    seg,
  );
  return at(toAxis(g, a), p);
}

/** Flat ring (washer, flange) about axis `a`. */
function annulus(a: Ax, rIn: number, rOut: number, from: number, to: number, p: V3 = [0, 0, 0], seg = 36) {
  return lathe(a, [[rIn, from], [rOut, from], [rOut, to], [rIn, to], [rIn, from]], p, seg);
}

/** Torus round axis `a`, at `along` on that axis, offset by p. */
function torus(a: Ax, R: number, tube: number, along: number, p: V3 = [0, 0, 0], seg = 40): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(R, tube, 8, seg);
  if (a === 0) g.rotateY(Math.PI / 2);
  else if (a === 1) g.rotateX(Math.PI / 2);
  const t: V3 = [p[0], p[1], p[2]];
  t[a] += along;
  return at(g, t);
}

/** Rounded box with half-sizes h centred at c. */
function rbox(c: V3, h: V3, r = 6, seg: V3 = [1, 1, 1], warp?: (p: THREE.Vector3, n: UVW) => void) {
  return at(block(h[0], h[1], h[2], r, seg, warp), c);
}

/** Sharp box with half-sizes h centred at c. */
function box(c: V3, h: V3): THREE.BufferGeometry {
  return at(new THREE.BoxGeometry(2 * h[0], 2 * h[1], 2 * h[2]), c);
}

/** `n` copies of make(i, angle) round a circle. */
function around(n: number, make: (i: number, ang: number) => THREE.BufferGeometry): THREE.BufferGeometry[] {
  return Array.from({ length: n }, (_, i) => make(i, (i * TAU) / n));
}

/** Concertina boot along Y from y0 to y1 between radii rMin and rMax. */
function bellows(rMin: number, rMax: number, y0: number, y1: number, folds = 5): [number, number][] {
  const pts: [number, number][] = [[rMin, y0]];
  for (let i = 0; i < folds; i++) {
    const a = y0 + ((y1 - y0) * (i + 0.5)) / folds;
    const b = y0 + ((y1 - y0) * (i + 1)) / folds;
    pts.push([rMax - (rMax - rMin) * 0.25 * (i / folds), a], [rMin, b]);
  }
  return pts;
}

/** Half-sizes of a box shape in local axes: [x, up, across]. */
function halves(s: Shape): V3 {
  const [lx, ly, lz] = s.size ?? [100, 100, 100];
  return [lx / 2, lz / 2, ly / 2];
}

/** Axis indices of h, longest first. */
function bySize(h: V3): [Ax, Ax, Ax] {
  const i: Ax[] = [0, 1, 2];
  i.sort((p, q) => h[q] - h[p]);
  return [i[0], i[1], i[2]];
}

/**
 * Build in a canonical frame (A along X, T along Y, B along Z) and turn it so
 * A and T land on the given local axes. B follows (right-handed).
 */
function framed(h: V3, A: Ax, T: Ax, build: (a: number, t: number, b: number) => Part[]): THREE.BufferGeometry {
  const B = (3 - A - T) as Ax;
  const g = merge(build(h[A], h[T], h[B]));
  const eb = new THREE.Vector3().crossVectors(UNIT[A], UNIT[T]);
  g.applyMatrix4(new THREE.Matrix4().makeBasis(UNIT[A], UNIT[T], eb));
  return g;
}

/** +1 for a part on the left of the car (or on the centre line), -1 on the right. */
const sideOf = (s: Shape) => ((s.center?.[1] ?? 0) >= 0 ? 1 : -1);

/** Smooth closed band through points in the local Y-Z plane, flattened to `width` along X. */
function band(pts: [number, number][], thick: number, width: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(
    pts.map(([z, y]) => new THREE.Vector3(0, y, z)),
    true,
    'centripetal',
  );
  const g = new THREE.TubeGeometry(curve, pts.length * 12, thick / 2, 6, true);
  g.scale(width / thick, 1, 1);
  return g;
}

/** Points hugging the outside of circles [z, y, r] taken in order round their centre. */
function wrap(circles: [number, number, number][]): [number, number][] {
  const cz = circles.reduce((s, c) => s + c[0], 0) / circles.length;
  const cy = circles.reduce((s, c) => s + c[1], 0) / circles.length;
  const ordered = [...circles].sort((p, q) => Math.atan2(p[1] - cy, p[0] - cz) - Math.atan2(q[1] - cy, q[0] - cz));
  const pts: [number, number][] = [];
  for (const [z, y, r] of ordered) {
    const base = Math.atan2(y - cy, z - cz);
    for (const d of [-0.7, 0, 0.7]) pts.push([z + r * Math.cos(base + d), y + r * Math.sin(base + d)]);
  }
  return pts;
}

// ------------------------------------------------------- electrical boxes

/** Control unit: case with a connector at one end, cooling ribs on top, mounting tabs. */
function moduleBox(s: Shape, fins: boolean): THREE.BufferGeometry {
  const h = halves(s);
  const [A, B, T] = bySize(h);
  void B;
  return framed(h, A, T, (a, t, b) => {
    const cw = Math.min(12, a * 0.18);
    const top = fins && t > 12 ? t * 0.72 : t;
    const parts: Part[] = [
      rbox([-cw / 2, (top - t) / 2, 0], [a - cw / 2, (top + t) / 2, b], Math.min(7, t * 0.35), [2, 2, 2]),
      [rbox([a - cw / 2, -t * 0.1, 0], [cw / 2, t * 0.55, b * 0.7], 2), 0.3],
      [box([a - cw / 2, t * 0.5, 0], [cw * 0.35, t * 0.12, b * 0.2]), 0.45],
      [box([-a + 5, -t + 1.2, b * 0.7], [7, 1.2, Math.min(8, b * 0.25)]), 0.8],
      [box([-a + 5, -t + 1.2, -b * 0.7], [7, 1.2, Math.min(8, b * 0.25)]), 0.8],
    ];
    if (top < t) {
      const n = Math.max(2, Math.min(14, Math.floor((b * 1.6) / 11)));
      for (let i = 0; i < n; i++) {
        const z = -b * 0.8 + (b * 1.6 * i) / (n - 1);
        parts.push([box([-cw / 2, (top + t) / 2, z], [(a - cw / 2) * 0.86, (t - top) / 2, 1.8]), 0.85]);
      }
    }
    return parts;
  });
}

/** Relay or fuse carrier: a base plate with rows of plug-in relays (cell) or fuses. */
function plugBoard(s: Shape, cell: number): THREE.BufferGeometry {
  const h = halves(s);
  const [A, , T] = bySize(h);
  return framed(h, A, T, (a, t, b) => {
    const parts: Part[] = [[rbox([0, -t * 0.7, 0], [a, t * 0.3, b], 4), 0.7]];
    const pitch = cell * 1.3;
    const nA = Math.max(1, Math.floor((a * 1.9) / pitch));
    const nB = Math.max(1, Math.floor((b * 1.9) / pitch));
    const tall = cell > 15 ? t * 0.7 : t * 0.45;
    for (let i = 0; i < nA && i < 12; i++) {
      for (let j = 0; j < nB && j < 12; j++) {
        const x = -a * 0.95 + pitch * (i + 0.5) + (a * 1.9 - nA * pitch) / 2;
        const z = -b * 0.95 + pitch * (j + 0.5) + (b * 1.9 - nB * pitch) / 2;
        const shade = [0.95, 0.6, 0.8, 0.5][(i + 2 * j) % 4];
        parts.push([rbox([x, -t * 0.4 + tall, z], [cell / 2, tall, cell / (cell > 15 ? 2 : 4)], 1.5), shade]);
      }
    }
    return parts;
  });
}

/** Battery: case with a darker lid, two terminal posts and side ribs. */
function battery(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [
    rbox([0, -hy * 0.1, 0], [hx, hy * 0.9, hz], 6, [1, 2, 2]),
    [rbox([0, hy * 0.86, 0], [hx * 1.0, hy * 0.1, hz], 5), 0.5],
  ];
  for (const k of [-1, 1]) {
    parts.push([cyl(1, 9, hy * 0.85, hy, [hx * 0.55, 0, k * hz * 0.78]), k > 0 ? 1.25 : 0.4]);
  }
  for (let i = 0; i < 5; i++) {
    const z = -hz * 0.8 + (hz * 1.6 * i) / 4;
    for (const k of [-1, 1]) parts.push([box([k * hx, -hy * 0.15, z], [1.5, hy * 0.6, 3]), 0.9]);
  }
  return merge(parts);
}

/** Climate control panel facing the cabin (+X): a display, two rotary knobs and a row of buttons. */
function controlPanel(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const face = hx * 0.2;
  const parts: Part[] = [
    [rbox([-hx * 0.4, 0, 0], [hx * 0.6, hy, hz], 6), 0.45],
    [rbox([face, hy * 0.35, 0], [2, hy * 0.28, hz * 0.34], 1.5), 0.12],
  ];
  for (const k of [-1, 1]) {
    parts.push([cyl(0, hy * 0.34, face, hx * 0.95, [0, -hy * 0.1, k * hz * 0.72], 28), 0.9]);
    parts.push([torus(0, hy * 0.34, 2, hx * 0.6, [0, -hy * 0.1, k * hz * 0.72], 28), 0.6]);
  }
  for (let i = 0; i < 5; i++) {
    const z = -hz * 0.4 + (hz * 0.8 * i) / 4;
    parts.push([rbox([face + 2, -hy * 0.55, z], [3, hy * 0.17, hz * 0.07], 1.5), 0.8]);
  }
  return merge(parts);
}

// ------------------------------------------------------ fluids and filters

/** Plastic fluid reservoir: tapered body, moulding seam, filler neck and dark cap, a hose nipple. */
function reservoir(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const rn = Math.min(hx, hz) * 0.3;
  const top = hy * 0.6;
  return merge([
    rbox([0, (top - hy) / 2, 0], [hx * 0.96, (top + hy) / 2, hz * 0.96], Math.min(hx, hz) * 0.3, [4, 6, 4], (p, { v }) => {
      const k = 1 - 0.1 * sm(0, -1, v);
      p.x *= k;
      p.z *= k;
    }),
    [rbox([0, hy * 0.1, 0], [hx * 0.98, 2.5, hz * 0.98], Math.min(hx, hz) * 0.3), 0.85],
    cyl(1, rn, top - 4, hy * 0.82, [hx * 0.35, 0, 0]),
    [cyl(1, rn * 1.25, hy * 0.8, hy, [hx * 0.35, 0, 0], 28), 0.3],
    [torus(1, rn * 1.25, 2, hy * 0.86, [hx * 0.35, 0, 0], 28), 0.4],
    [cyl(2, 6, hz * 0.7, hz, [-hx * 0.3, -hy * 0.75, 0], 16), 0.85],
    [box([hx * 0.96, -hy * 0.2, hz * 0.3], [0.8, 1.2, hz * 0.2]), 0.5],
    [box([hx * 0.96, -hy * 0.55, hz * 0.3], [0.8, 1.2, hz * 0.2]), 0.5],
  ]);
}

/** Metal canister along +Y: domed ends, two bands, ports or a cap on top. */
function canister(R: number, L: number, cap: boolean): Part[] {
  const d = Math.min(R * 0.3, L * 0.15);
  const parts: Part[] = [
    lathe(1, [[0, -L / 2], [R * 0.75, -L / 2], [R * 0.96, -L / 2 + d * 0.5], [R, -L / 2 + d], [R, L / 2 - d], [R * 0.96, L / 2 - d * 0.5], [R * 0.75, L / 2], [0, L / 2]]),
    [torus(1, R, 1.8, -L * 0.22), 0.85],
    [torus(1, R, 1.8, L * 0.22), 0.85],
  ];
  if (cap) {
    parts.push([cyl(1, R * 0.55, L / 2 - 6, L / 2, [0, 0, 0], 28), 0.3]);
  } else {
    for (const k of [-1, 1]) parts.push([cyl(1, R * 0.16, L / 2 - d, L / 2, [k * R * 0.4, 0, 0], 16), 0.65]);
  }
  return parts;
}

/** Radiator or condenser: dark core with tube rows on both faces, side tanks, top and bottom rails. */
function heatExchanger(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const tw = Math.min(16, hz * 0.08);
  const parts: Part[] = [
    [box([0, 0, 0], [hx * 0.8, hy * 0.9, hz - tw]), 0.45],
    [rbox([0, 0, hz - tw], [hx, hy, tw], Math.min(5, hx * 0.5)), 0.85],
    [rbox([0, 0, -hz + tw], [hx, hy, tw], Math.min(5, hx * 0.5)), 0.85],
    [box([0, hy - 4, 0], [hx * 0.9, 4, hz - tw]), 0.8],
    [box([0, -hy + 4, 0], [hx * 0.9, 4, hz - tw]), 0.8],
  ];
  const n = Math.floor((hy * 1.8) / 11);
  for (let i = 0; i < n; i++) {
    const y = -hy * 0.9 + 5.5 + 11 * i;
    for (const k of [-1, 1]) parts.push([box([k * hx * 0.82, y, 0], [hx * 0.04 + 0.6, 1.6, hz - tw]), 1.05]);
  }
  return merge(parts);
}

/** Pleated filter element in a frame. */
function filterPanel(s: Shape): THREE.BufferGeometry {
  const h = halves(s);
  const [A, , T] = bySize(h);
  return framed(h, A, T, (a, t, b) => {
    const parts: Part[] = [
      [box([0, 0, b - 3], [a, t, 3]), 0.6],
      [box([0, 0, -b + 3], [a, t, 3]), 0.6],
      [box([a - 3, 0, 0], [3, t, b]), 0.6],
      [box([-a + 3, 0, 0], [3, t, b]), 0.6],
    ];
    const pitch = 9;
    const n = Math.floor((a * 2 - 8) / pitch);
    for (let i = 0; i < n; i++) {
      const g = new THREE.BoxGeometry(1.2, t * 1.9, (b - 6) * 2);
      g.rotateZ(i % 2 ? 0.45 : -0.45);
      g.translate(-a + 4 + pitch * (i + 0.5), 0, 0);
      parts.push([g, i % 2 ? 0.95 : 0.8]);
    }
    return parts;
  });
}

// ------------------------------------------------------ rotating machinery

/** Belt-driven unit along +Y (alternator, A/C compressor, pumps): finned body, grooved pulley at +Y, a mounting ear. */
function pulleyUnit(R: number, L: number): Part[] {
  const pl = Math.min(L * 0.38, 22);
  const y1 = L / 2 - pl;
  const parts: Part[] = [
    lathe(1, [[0, -L / 2], [R * 0.85, -L / 2], [R, -L / 2 + 3], [R, y1 - 2], [R * 0.88, y1], [0, y1]]),
    [torus(1, R, 1.6, -L / 2 + (L - pl) * 0.35), 0.4],
    [torus(1, R, 1.6, -L / 2 + (L - pl) * 0.65), 0.4],
    [cyl(1, R * 0.55, y1, L / 2, [0, 0, 0], 32), 0.8],
    [cyl(1, R * 0.15, L / 2 - 1, L / 2 + 2, [0, 0, 0], 6), 0.55],
    [rbox([-R * 0.92, -L * 0.1, 0], [R * 0.16, (L - pl) * 0.32, R * 0.22], 3), 0.85],
  ];
  for (let i = 0; i < 4; i++) parts.push([torus(1, R * 0.55, 1.3, y1 + (pl * (i + 0.5)) / 4), 0.5]);
  return parts;
}

/** Crankshaft pulley / vibration damper: grooved outer ring on a rubber ring, hub and centre bolt. */
function damperPulley(R: number, L: number): Part[] {
  const parts: Part[] = [
    [annulus(1, R * 0.76, R, -L / 2, L / 2, [0, 0, 0], 48), 0.9],
    [annulus(1, R * 0.66, R * 0.76, -L * 0.4, L * 0.4, [0, 0, 0], 48), 0.3],
    [cyl(1, R * 0.66, -L * 0.3, L * 0.3, [0, 0, 0], 40), 0.85],
    [cyl(1, R * 0.16, L * 0.3, L / 2 + 2, [0, 0, 0], 6), 0.55],
  ];
  for (let i = 0; i < 5; i++) parts.push([torus(1, R, 1.4, -L / 2 + (L * (i + 0.5)) / 5, [0, 0, 0], 48), 0.6]);
  return parts;
}

/** Starter along +Y: motor, nose with pinion at -Y, solenoid riding on top. */
function starter(R: number, L: number): Part[] {
  const nose = L * 0.28;
  return [
    lathe(1, [[0, -L / 2 + nose], [R * 0.8, -L / 2 + nose], [R * 0.82, L / 2 - 6], [R * 0.6, L / 2], [0, L / 2]]),
    [cyl(1, R * 0.55, -L / 2 + 8, -L / 2 + nose, [0, 0, 0], 28), 0.85],
    [cyl(1, R * 0.3, -L / 2, -L / 2 + 10, [0, 0, 0], 12), 0.6],
    [cyl(1, R * 0.4, -L * 0.2, L * 0.3, [-R * 0.95, 0, 0], 24), 0.95],
    [cyl(1, 5, L * 0.3, L * 0.3 + 8, [-R * 0.95, 0, 0], 8), 0.5],
    [torus(1, R * 0.81, 1.5, L * 0.1), 0.5],
  ];
}

/** Clutch along +Y: flywheel with ring gear at +Y (engine side), pressure plate cover with diaphragm fingers toward -Y. */
function clutch(R: number, L: number): Part[] {
  const fw = L * 0.32;
  const parts: Part[] = [
    [cyl(1, R * 0.95, L / 2 - fw, L / 2, [0, 0, 0], 56), 0.85],
    lathe(1, [[0, -L * 0.3 - 2], [R * 0.32, -L * 0.3 - 2], [R * 0.32, -L * 0.3], [R * 0.78, -L * 0.22], [R * 0.92, -L * 0.02], [R * 0.92, L / 2 - fw]], [0, 0, 0], 48),
    [cyl(1, R * 0.17, -L / 2, -L * 0.3, [0, 0, 0], 24), 0.6],
  ];
  parts.push(
    ...around(72, (_, ang) => {
      const g = new THREE.BoxGeometry(R * 0.05, L * 0.2, R * 0.035);
      g.translate(R * 0.97, L / 2 - L * 0.12, 0);
      g.rotateY(ang);
      return g;
    }).map((g): Part => [g, 0.7]),
  );
  parts.push(
    ...around(12, (_, ang) => {
      const g = new THREE.BoxGeometry(R * 0.32, 3, R * 0.06);
      g.translate(R * 0.42, -L * 0.3 - 1.5, 0);
      g.rotateY(ang);
      return g;
    }).map((g): Part => [g, 0.75]),
  );
  return parts;
}

// ------------------------------------------------------------ brakes, hubs

/** Vented, cross-drilled disc along +Y (outboard): two friction rings on vanes, a hat with bolt holes. */
function brakeDisc(R: number, L: number): Part[] {
  const pt = L * 0.32;
  const rIn = R * 0.56;
  const parts: Part[] = [
    [annulus(1, rIn, R, -L / 2, -L / 2 + pt, [0, 0, 0], 64), 0.9],
    [annulus(1, rIn, R, L / 2 - pt, L / 2, [0, 0, 0], 64), 0.9],
    [annulus(1, R * 0.34, rIn, -L / 2 + pt, L / 2, [0, 0, 0], 48), 0.8],
    [cyl(1, rIn, L / 2 - 4, L / 2, [0, 0, 0], 48), 0.85],
    [cyl(1, R * 0.13, L / 2, L / 2 + 0.6, [0, 0, 0], 24), 0.15],
  ];
  parts.push(
    ...around(36, (_, ang) => {
      const g = new THREE.BoxGeometry((R - rIn) * 0.95, L - 2 * pt, 4);
      g.translate((R + rIn) / 2, 0, 0);
      g.rotateY(ang);
      return g;
    }).map((g): Part => [g, 0.35]),
  );
  parts.push(
    ...around(5, (_, ang) => cyl(1, 7, L / 2, L / 2 + 0.6, [R * 0.38 * Math.cos(ang), 0, R * 0.38 * Math.sin(ang)], 12)).map(
      (g): Part => [g, 0.15],
    ),
  );
  for (const y of [-L / 2 - 0.6, L / 2]) {
    parts.push(
      ...around(30, (i, ang) => {
        const r = R * (0.64 + 0.11 * (i % 3));
        return cyl(1, 4, y, y + 0.6, [r * Math.cos(ang + i * 0.05), 0, r * Math.sin(ang + i * 0.05)], 8);
      }).map((g): Part => [g, 0.2]),
    );
  }
  return parts;
}

/** Wheel carrier and hub along +Y (outboard): flange with five studs, bearing housing, upright. */
function hub(R: number, L: number): Part[] {
  const fl = Math.max(8, L * 0.14);
  const parts: Part[] = [
    [cyl(1, R, L / 2 - fl, L / 2, [0, 0, 0], 40), 0.95],
    [cyl(1, R * 0.62, -L / 2, L / 2 - fl, [0, 0, 0], 32), 0.8],
    [cyl(1, R * 0.26, L / 2, L / 2 + 6, [0, 0, 0], 24), 0.6],
    // upright: up and down from the housing (local -Z/+Z here is car up/down once turned)
    [rbox([0, -L * 0.22, 0], [R * 0.32, L * 0.22, R * 0.98], 10, [1, 1, 3]), 0.75],
  ];
  parts.push(
    ...around(5, (_, ang) => cyl(1, Math.max(5, R * 0.075), L / 2, L / 2 + 14, [R * 0.62 * Math.cos(ang), 0, R * 0.62 * Math.sin(ang)], 10)).map(
      (g): Part => [g, 0.8],
    ),
  );
  return parts;
}

/** Wheel spacer along +Y: a ring with five bolt holes. */
function spacer(R: number, L: number): Part[] {
  const parts: Part[] = [annulus(1, R * 0.4, R, -L / 2, L / 2, [0, 0, 0], 48)];
  for (const y of [-L / 2 - 0.4, L / 2]) {
    parts.push(
      ...around(5, (_, ang) => cyl(1, 7, y, y + 0.4, [R * 0.62 * Math.cos(ang), 0, R * 0.62 * Math.sin(ang)], 12)).map(
        (g): Part => [g, 0.2],
      ),
    );
  }
  return parts;
}

/**
 * Brake caliper straddling the disc edge: two halves bent along the disc's
 * arc, a bridge over the rim, piston bulges on both faces, a bleed nipple.
 */
function caliper(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const cx = s.center?.[0] ?? 0;
  const axle = cx < 1175 ? 0 : 2350;
  const dir = cx >= axle ? 1 : -1; // the disc's rim side
  const bend = hy / 2.7;
  const arc = (p: THREE.Vector3) => {
    const v = p.y / hy;
    p.x -= dir * bend * v * v;
  };
  const parts: Part[] = [];
  for (const k of [-1, 1]) {
    parts.push(rbox([-dir * hx * 0.1, 0, k * hz * 0.64], [hx * 0.8, hy, hz * 0.36], 14, [2, 8, 2], arc));
    for (const y of [-0.45, 0.45]) {
      const g = cyl(2, hy * 0.2, k > 0 ? hz * 0.9 : -hz, k > 0 ? hz : -hz * 0.9, [0, y * hy, 0], 24);
      g.translate(-dir * (bend * y * y + hx * 0.1), 0, 0);
      parts.push([g, 1.12]);
    }
  }
  parts.push(rbox([dir * hx * 0.55, 0, 0], [hx * 0.45, hy * 0.85, hz], 12, [2, 8, 2], arc));
  parts.push([cyl(1, 4, hy * 0.6, hy * 0.6 + 14, [dir * hx * 0.2 - dir * bend * 0.36, 0, hz * 0.6], 8), 0.6]);
  return merge(parts);
}

// ------------------------------------------------------------ driveline

/** Drive shaft along Y: thin shaft, a CV joint and rubber boot at each end. */
function driveShaft(R: number, L: number): Part[] {
  const parts: Part[] = [cyl(1, R * 0.38, -L * 0.24, L * 0.24, [0, 0, 0], 16)];
  for (const k of [-1, 1]) {
    const e = (k * L) / 2;
    const j = L * 0.12;
    parts.push([lathe(1, k > 0 ? [[0, e - j], [R * 0.9, e - j], [R, e - j * 0.5], [R * 0.95, e], [0, e]] : [[0, e], [R * 0.95, e], [R, e + j * 0.5], [R * 0.9, e + j], [0, e + j]]), 0.85]);
    const b0 = e - k * j;
    const b1 = e - k * L * 0.26;
    const pts = bellows(R * 0.45, R * 0.88, Math.min(b0, b1), Math.max(b0, b1), 5);
    parts.push([lathe(1, pts), 0.32]);
  }
  return parts;
}

/** Steering rack along Y: tube, boots, tie rods, pinion housing rising toward the driver's side, mounting clamps. */
function rack(R: number, L: number): Part[] {
  const parts: Part[] = [cyl(1, R * 0.75, -L * 0.33, L * 0.33, [0, 0, 0], 20)];
  for (const k of [-1, 1]) {
    const a = k * L * 0.33;
    const b = k * L * 0.45;
    parts.push([lathe(1, bellows(R * 0.6, R, Math.min(a, b), Math.max(a, b), 6)), 0.32]);
    parts.push([cyl(1, R * 0.28, Math.min(b, k * L * 0.5), Math.max(b, k * L * 0.5), [0, 0, 0], 12), 0.85]);
    parts.push([rbox([0, k * L * 0.16, 0], [R * 1.05, 8, R * 1.05], 4), 0.7]);
  }
  // pinion housing: along local -Z here, which is up once the part is turned across the car
  parts.push([cyl(2, R * 0.8, -R * 2.6, 0, [0, L * 0.28, 0], 20), 0.9]);
  return parts;
}

/** Gearbox case: tapering toward the front, ribs, a flange at the rear, shift housing on top. */
function gearbox(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const taper = (u: number) => 1 - 0.26 * sm(0.3, -1, u);
  const parts: Part[] = [
    block(hx, hy, hz, Math.min(hy, hz) * 0.35, [8, 6, 6], (p, { u }) => {
      const k = taper(u);
      p.y *= k;
      p.z *= k;
    }),
  ];
  for (const u of [-0.55, -0.15, 0.25, 0.6]) {
    const k = taper(u) * 1.03;
    parts.push([rbox([u * hx, 0, 0], [3, hy * k, hz * k], Math.min(hy, hz) * 0.35 * k), 0.85]);
  }
  parts.push([rbox([hx - 5, 0, 0], [5, hy * 1.03, hz * 1.03], Math.min(hy, hz) * 0.36), 0.8]);
  parts.push([rbox([-hx * 0.5, hy * 0.72, hz * 0.2], [hx * 0.18, hy * 0.24, hz * 0.28], 10), 0.9]);
  parts.push([cyl(2, 10, hz * 0.2, hz * 0.55, [-hx * 0.5, hy * 0.82, 0], 12), 0.7]);
  for (const x of [-0.2, 0.3]) parts.push([cyl(2, 9, hz * 0.95, hz * 1.02, [x * hx, -hy * 0.4, 0], 6), 0.55]);
  return merge(parts);
}

/** Final drive: a rounded case with an output flange either side. */
function finalDrive(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const rf = Math.min(hy, hx) * 0.55;
  const parts: Part[] = [rbox([0, 0, 0], [hx, hy * 0.85, hz * 0.68], Math.min(hx, hy) * 0.6, [3, 4, 3])];
  for (const k of [-1, 1]) {
    parts.push([cyl(2, rf, k > 0 ? hz * 0.66 : -hz, k > 0 ? hz : -hz * 0.66, [0, 0, 0], 32), 0.85]);
    parts.push(
      ...around(6, (_, ang) => cyl(2, 4, k > 0 ? hz : -hz - 3, k > 0 ? hz + 3 : -hz, [rf * 0.7 * Math.cos(ang), rf * 0.7 * Math.sin(ang), 0], 6)).map(
        (g): Part => [g, 0.55],
      ),
    );
  }
  return merge(parts);
}

/** Hydraulic cylinder along X (clutch master/slave): body, two-ear flange, booted pushrod, port on top. */
function hydraulicCylinder(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const r = Math.min(hy, hz) * 0.55;
  return merge([
    cyl(0, r, -hx * 0.55, hx, [0, 0, 0], 24),
    [rbox([-hx * 0.55, 0, 0], [3, hy * 0.45, hz], 3), 0.85],
    [cyl(0, r * 0.7, -hx * 0.9, -hx * 0.55, [0, 0, 0], 16), 0.32],
    [cyl(0, 3.5, -hx, -hx * 0.85, [0, 0, 0], 10), 1.3],
    [cyl(1, 5, r * 0.8, hy, [hx * 0.45, 0, 0], 12), 0.8],
  ]);
}

// ------------------------------------------------------------ engine

/** Crankcase: two halves split on the centre line, a seam flange, ribs underneath. */
function crankcase(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [
    rbox([0, 0, 0], [hx * 0.97, hy * 0.97, hz], 40, [4, 4, 4]),
    [rbox([0, 0, 0], [hx, hy, 3], 38), 0.82],
  ];
  for (let i = 0; i < 5; i++) {
    const x = -hx * 0.7 + (hx * 1.4 * i) / 4;
    parts.push([rbox([x, -hy * 0.8, 0], [3, hy * 0.18, hz * 0.85], 2), 0.9]);
  }
  return merge(parts);
}

/** Oil pan: flange on top, tapered pan, fins and a drain plug underneath. */
function oilPan(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [
    [rbox([0, hy - 2, 0], [hx, 2, hz], 8), 0.85],
    rbox([0, -2, 0], [hx * 0.93, hy - 2, hz * 0.93], Math.min(10, hy * 0.6), [3, 2, 3], (p, { v }) => {
      const k = 1 - 0.06 * sm(0, -1, v);
      p.x *= k;
      p.z *= k;
    }),
    [cyl(1, 9, -hy - 4, -hy + 1, [hx * 0.5, 0, 0], 6), 0.5],
  ];
  for (let i = 0; i < 6; i++) {
    const z = -hz * 0.7 + (hz * 1.4 * i) / 5;
    parts.push([box([0, -hy - 1, z], [hx * 0.75, 2, 1.5]), 0.9]);
  }
  return merge(parts);
}

/** Intake manifold: a plenum log along the car with an inlet flange, and three runners down to each head. */
function intakeManifold(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const r = hy * 0.72;
  const parts: Part[] = [
    lathe(0, [[0, -hx], [r * 0.8, -hx], [r, -hx * 0.9], [r, hx * 0.85], [r * 0.85, hx * 0.92], [0, hx * 0.92]], [0, hy * 0.2, 0]),
    [annulus(0, r * 0.55, r * 0.95, hx * 0.88, hx, [0, hy * 0.2, 0]), 0.85],
  ];
  for (const k of [-1, 0, 1]) {
    for (const side of [-1, 1]) {
      const x = k * hx * 0.66;
      const c = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(x, hy * 0.2, side * r * 0.6),
        new THREE.Vector3(x, hy * 0.3, side * hz * 0.75),
        new THREE.Vector3(x, -hy * 0.85, side * hz * 0.92),
      );
      parts.push([new THREE.TubeGeometry(c, 16, Math.min(22, hy * 0.36), 12, false), 0.95]);
      parts.push([rbox([x, -hy * 0.9, side * hz * 0.92], [26, 5, 26], 4), 0.8]);
    }
  }
  return merge(parts);
}

/** Air cleaner housing: lower box, domed lid with ribs, seam lip with clips, outlet duct forward. */
function airbox(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [
    [rbox([0, -hy * 0.45, 0], [hx, hy * 0.55, hz], 22, [2, 2, 3]), 0.9],
    rbox([0, hy * 0.45, 0], [hx * 0.98, hy * 0.45, hz * 0.98], 28, [4, 3, 6], (p, { u, w }) => {
      p.y += (1 - u * u) * (1 - w * w) * hy * 0.1;
    }),
    [rbox([0, hy * 0.02, 0], [hx * 1.0, 3, hz], 22), 0.75],
    [cyl(0, hy * 0.42, -hx, -hx * 0.6, [0, -hy * 0.4, 0], 28), 0.55],
  ];
  for (const z of [-0.6, 0, 0.6]) parts.push([rbox([0, hy * 0.92, z * hz], [hx * 0.7, 3, 5], 2), 1.05]);
  for (const z of [-0.75, 0.75]) for (const k of [-1, 1]) parts.push([box([k * hx, hy * 0.02, z * hz], [3, 12, 8]), 0.5]);
  return merge(parts);
}

/** Throttle body along +Y: open bore with flanges, the throttle plate, motor housing on top. */
function throttleBody(R: number, L: number): Part[] {
  return [
    [annulus(1, R * 0.62, R * 0.76, -L / 2, L / 2), 0.9],
    [annulus(1, R * 0.62, R, -L / 2, -L / 2 + 8), 0.85],
    [annulus(1, R * 0.62, R, L / 2 - 8, L / 2), 0.85],
    [(() => {
      const g = new THREE.CylinderGeometry(R * 0.6, R * 0.6, 2, 28);
      g.rotateX(0.5);
      return g;
    })(), 0.3],
    [cyl(1, R * 0.3, -L * 0.3, L * 0.25, [-R * 0.95, 0, 0], 20), 0.6],
    [box([-R * 0.95, L * 0.32, 0], [R * 0.2, 7, R * 0.15]), 0.3],
  ];
}

/** Pulleys for a car that lists none: the crankshaft low in the middle, an accessory up on each side. */
const PLAIN_PULLEYS: [number, number, number][] = [
  [0, -0.5, 0.4],
  [0.65, 0.6, 0.3],
  [-0.65, 0.6, 0.3],
];

/**
 * Serpentine accessory belt round the pulleys: [across, up, radius] normalised
 * to the belt-drive box, the car's own layout (accessoryBelt in shapes.json)
 * or the plain one.
 */
function accessoryBelt(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const pulleys = CAR.shapes?.accessoryBelt?.pulleys ?? PLAIN_PULLEYS;
  const c = pulleys.map(([z, y, r]): [number, number, number] => [z * hz, y * hy, r * hy * 0.85]);
  const g = band(wrap(c), 6, Math.min(22, hx * 1.4));
  return merge([[g, 0.35]]);
}

/** Timing chain round the intermediate-shaft sprocket and the two camshaft sprockets, with tooth rings. */
function timingChain(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const side = sideOf(s);
  const sprockets: [number, number, number][] = [
    [-0.5 * side * hz, -0.25 * hy, 0.3 * hy],
    [0.5 * side * hz, 0.48 * hy, 0.32 * hy],
    [0.5 * side * hz, -0.32 * hy, 0.32 * hy],
  ];
  const parts: Part[] = [[band(wrap(sprockets.map(([z, y, r]) => [z, y, r + 4] as [number, number, number])), 5, hx * 1.4), 0.45]];
  for (const [z, y, r] of sprockets) {
    parts.push([cyl(0, r, -hx * 0.4, hx * 0.4, [0, y, z], 32), 0.8]);
    parts.push([cyl(0, r * 0.3, -hx * 0.6, hx * 0.6, [0, y, z], 6), 0.55]);
  }
  return merge(parts);
}

/** Ignition coils on a bank: one coil pack per cylinder with its connector. */
function coilRow(s: Shape): THREE.BufferGeometry {
  const h = halves(s);
  const [A, , T] = bySize(h);
  return framed(h, A, T, (a, t, b) => {
    const pitch = (2 * a) / 3;
    const parts: Part[] = [];
    for (const k of [-1, 0, 1]) {
      const x = k * pitch;
      parts.push(rbox([x, 0, b * 0.1], [Math.min(34, pitch * 0.38), t * 0.95, b * 0.85], 5));
      parts.push([rbox([x + Math.min(20, pitch * 0.2), 0, -b * 0.8], [12, t * 0.6, b * 0.2], 2), 0.3]);
    }
    return parts;
  });
}

/** Fuel rail along X with an injector under each cylinder and the feed at the rear. */
function fuelRail(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const r = Math.min(hy, hz) * 0.65;
  const parts: Part[] = [cyl(0, r, -hx, hx * 0.9, [0, 0, 0], 16), [cyl(0, 4.5, hx * 0.9, hx, [0, 0, 0], 10), 0.8]];
  for (const k of [-1, 0, 1]) {
    parts.push([cyl(1, 7, -hy * 2.4, -r * 0.5, [k * hx * 0.84, 0, 0], 12), 0.45]);
    parts.push([cyl(1, 9, -hy * 1.3, -hy * 0.9, [k * hx * 0.84, 0, 0], 12), 0.3]);
  }
  return merge(parts);
}

/** Engine carrier: a cross beam with a rubber mount at each end. */
function engineCarrier(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [rbox([0, hy * 0.1, 0], [hx * 0.8, hy * 0.55, hz * 0.86], 10, [1, 1, 4])];
  for (const k of [-1, 1]) {
    const z = k * (hz - 36);
    parts.push([cyl(1, 32, -hy, hy * 0.55, [0, 0, z], 28), 0.32]);
    parts.push([cyl(1, 35, hy * 0.55, hy, [0, 0, z], 28), 0.85]);
    parts.push([cyl(1, 8, hy, hy + 8, [0, 0, z], 6), 0.55]);
  }
  return merge(parts);
}

/** Chain tensioner along +Y: hex head, sealing washer, threaded body (head up or down). */
function tensioner(R: number, L: number): Part[] {
  return [
    [cyl(1, R, L / 2 - L * 0.3, L / 2, [0, 0, 0], 6), 0.85],
    [cyl(1, R * 1.05, L / 2 - L * 0.36, L / 2 - L * 0.3, [0, 0, 0], 24), 0.7],
    cyl(1, R * 0.7, -L / 2, L / 2 - L * 0.36, [0, 0, 0], 20),
    ...[0.2, 0.4, 0.6].map((f): Part => [torus(1, R * 0.7, 1.2, -L / 2 + L * 0.64 * f, [0, 0, 0], 20), 0.8]),
  ];
}

/** Cover plate along +Y, its flange at +Y: raised boss, centre nut, three bolts. */
function coverPlate(R: number, L: number): Part[] {
  const f = L / 2 - L * 0.35;
  return [
    [cyl(1, R, f, L / 2, [0, 0, 0], 40), 0.85],
    cyl(1, R * 0.58, -L / 2 + 4, f, [0, 0, 0], 32),
    [cyl(1, R * 0.2, -L / 2, -L / 2 + 4, [0, 0, 0], 6), 0.55],
    ...around(3, (_, ang) => cyl(1, 6, f - 5, f, [R * 0.8 * Math.cos(ang), 0, R * 0.8 * Math.sin(ang)], 6)).map((g): Part => [g, 0.55]),
  ];
}

/** Shaft seal along Y: metal case and a dark rubber lip. */
function shaftSeal(R: number, L: number): Part[] {
  return [
    [annulus(1, R * 0.62, R, -L / 2, L / 2, [0, 0, 0], 48), 0.9],
    [torus(1, R * 0.66, L * 0.35, 0, [0, 0, 0], 48), 0.3],
  ];
}

// --------------------------------------------------------------- exhaust

/** Catalytic converter along +Y: cones to the pipes, a body with bands, an oxygen sensor on each cone. */
function catalyst(R: number, L: number): Part[] {
  return [
    lathe(1, [[0, -L / 2], [R * 0.38, -L / 2], [R * 0.38, -L * 0.42], [R * 0.97, -L * 0.27], [R, -L * 0.22], [R, L * 0.22], [R * 0.97, L * 0.27], [R * 0.38, L * 0.42], [R * 0.38, L / 2], [0, L / 2]]),
    [torus(1, R, 2, -L * 0.12), 0.85],
    [torus(1, R, 2, L * 0.12), 0.85],
    [cyl(0, 8, -R * 0.95, -R * 0.55, [0, -L * 0.36, 0], 12), 0.5],
    [cyl(0, 8, -R * 0.95, -R * 0.55, [0, L * 0.36, 0], 12), 0.5],
  ];
}

/** Muffler: an oval box along its longest side, seam bands, an inlet and an outlet pipe at opposite corners. */
function muffler(s: Shape): THREE.BufferGeometry {
  const h = halves(s);
  const [A, , T] = bySize(h);
  return framed(h, A, T, (a, t, b) => {
    const r = Math.min(t, b) * 0.45;
    const body = a * 0.88;
    const rp = Math.min(t, b) * 0.2;
    return [
      rbox([0, 0, 0], [body, t, b], r, [6, 6, 6]),
      [rbox([-body * 0.55, 0, 0], [2.5, t * 1.0, b * 1.0], r), 0.85],
      [rbox([body * 0.55, 0, 0], [2.5, t * 1.0, b * 1.0], r), 0.85],
      [cyl(0, rp, -a, -body + 2, [0, t * 0.35, b * 0.4], 20), 0.9],
      [cyl(0, rp, body - 2, a, [0, -t * 0.35, -b * 0.4], 20), 0.9],
    ];
  });
}

// ----------------------------------------------------------- fuel, pumps

/** Fuel tank: rounded, the top front edge chamfered, a seam flange round the middle. */
function fuelTank(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const shape = (p: THREE.Vector3, { u, v }: UVW) => {
    p.y -= sm(0.2, 1, v) * sm(0, -1, u) * hy * 0.35;
  };
  return merge([
    rbox([0, 0, 0], [hx, hy, hz], 40, [8, 6, 10], shape),
    [rbox([0, -hy * 0.15, 0], [hx * 1.01, 3, hz * 1.01], 40), 0.85],
  ]);
}

/** In-tank pump unit along +Y (up): flange with locking ring, connector and hose nipples, pump body below. */
function tankPump(R: number, L: number): Part[] {
  const f = L / 2 - 14;
  return [
    [cyl(1, R, f, f + 6, [0, 0, 0], 40), 0.85],
    [torus(1, R * 0.96, 2.5, f + 3, [0, 0, 0], 40), 0.55],
    cyl(1, R * 0.55, -L / 2, f, [0, 0, 0], 28),
    [rbox([R * 0.3, f + 10, 0], [14, 6, 10], 3), 0.3],
    [cyl(1, 5, f + 4, L / 2, [-R * 0.4, 0, R * 0.25], 10), 0.8],
    [cyl(1, 5, f + 4, L / 2, [-R * 0.4, 0, -R * 0.25], 10), 0.8],
  ];
}

/** Electric pump: motor along the longest side, a pump head on its end, connector on the motor. */
function electricPump(s: Shape): THREE.BufferGeometry {
  const h = halves(s);
  const [A, , T] = bySize(h);
  return framed(h, A, T, (a, t, b) => {
    const r = Math.min(t, b) * 0.78;
    return [
      cyl(0, r, -a, a * 0.15, [0, 0, 0], 28),
      [cyl(0, r * 0.75, -a - 0.5, -a * 0.9, [0, 0, 0], 28), 0.7],
      [rbox([a * 0.58, 0, 0], [a * 0.42, t * 0.92, b * 0.92], 6), 0.85],
      [cyl(1, 6, t * 0.6, t, [a * 0.6, 0, 0], 12), 0.8],
      [rbox([-a * 0.4, r * 0.95, 0], [10, 6, 8], 2), 0.3],
    ];
  });
}

/** Hydraulic unit (ABS/PSM): valve block with line ports, pump motor on one side, control unit on the other. */
function hydraulicUnit(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [
    rbox([hx * 0.1, 0, 0], [hx * 0.55, hy * 0.75, hz * 0.85], 5),
    [cyl(0, hy * 0.45, -hx, -hx * 0.44, [0, 0, 0], 28), 0.7],
    [rbox([hx * 0.83, 0, 0], [hx * 0.17, hy * 0.8, hz * 0.92], 4), 0.3],
  ];
  for (let i = 0; i < 6; i++) {
    const x = hx * (-0.25 + 0.5 * (i % 2)) + hx * 0.1;
    const z = hz * (-0.55 + 0.55 * Math.floor(i / 2));
    parts.push([cyl(1, 6, hy * 0.75, hy * 0.95, [x, 0, z], 6), 0.75]);
  }
  return merge(parts);
}

/** Brake booster along +Y with the master cylinder toward -Y and its reservoir on top. */
function brakeBooster(R: number, L: number): Part[] {
  const y0 = L / 2 - L * 0.55;
  const d = R * 0.1;
  const rm = R * 0.22;
  return [
    lathe(1, [[0, y0], [R * 0.9, y0], [R, y0 + d], [R, L / 2 - d], [R * 0.9, L / 2], [0, L / 2]], [0, 0, 0], 48),
    [torus(1, R, 3, (y0 + L / 2) / 2, [0, 0, 0], 48), 0.8],
    [cyl(1, rm, -L / 2, y0, [0, 0, 0], 24), 0.9],
    [rbox([0, y0 - 4, 0], [R * 0.36, 4, R * 0.36], 4), 0.8],
    // reservoir on the master cylinder: local -X here is up once the part lies along the car
    [rbox([-(rm + R * 0.22), (y0 - L / 2) / 2, 0], [R * 0.22, L * 0.16, R * 0.32], 8), 1.2],
    [cyl(0, R * 0.12, -(rm + R * 0.58), -(rm + R * 0.44), [0, (y0 - L / 2) / 2, 0], 20), 0.3],
  ];
}

// ------------------------------------------------------------- body, top

/** Soft-top hydraulic ram along +Y: barrel, chrome rod, gland nut, an eye at each end. */
function ram(R: number, L: number): Part[] {
  return [
    cyl(1, R, -L / 2 + R * 1.3, L * 0.1, [0, 0, 0], 20),
    [cyl(1, R * 0.4, L * 0.1, L / 2 - R * 1.3, [0, 0, 0], 12), 1.35],
    [cyl(1, R * 0.8, L * 0.1, L * 0.1 + 8, [0, 0, 0], 6), 0.7],
    [torus(0, R * 0.6, R * 0.28, 0, [0, -L / 2 + R * 0.7, 0], 16), 0.85],
    [torus(0, R * 0.6, R * 0.28, 0, [0, L / 2 - R * 0.7, 0], 16), 0.85],
    [cyl(0, 4, R * 0.6, R * 1.4, [0, -L * 0.2, 0], 8), 0.7],
  ];
}

/** Folded soft top: three stacked layers of fabric, slightly crowned. */
function foldedTop(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const crown = (p: THREE.Vector3, { w }: UVW) => {
    p.y += (1 - w * w) * hy * 0.12;
  };
  return merge(
    [0, 1, 2].map((i): Part => [
      rbox([-hx * 0.03 * i, -hy * 0.62 + hy * 0.62 * i, 0], [hx * (1 - 0.06 * i), hy * 0.3, hz * (1 - 0.03 * i)], 24, [3, 2, 6], crown),
      [0.85, 1, 0.92][i],
    ]),
  );
}

/** Top latch at the windscreen frame: base plate, two hooks, a drive motor. */
function topLatch(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const hook = (p: THREE.Vector3, { v }: UVW) => {
    p.x -= sm(0, -1, v) * hx * 0.4;
  };
  const parts: Part[] = [[rbox([0, hy * 0.4, 0], [hx, hy * 0.6, hz], 6), 0.7]];
  for (const k of [-1, 1]) parts.push(rbox([-hx * 0.2, -hy * 0.35, k * hz * 0.65], [hx * 0.5, hy * 0.65, 9], 4, [1, 3, 1], hook));
  parts.push([cyl(2, hy * 0.6, -hz * 0.3, hz * 0.3, [hx * 0.35, hy * 0.2, 0], 20), 0.5]);
  return merge(parts);
}

/** Wiper motor and linkage across the car: motor with gearbox, a link bar, a spindle at each end. */
function wiperLinkage(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [[cyl(2, 6, -hz * 0.8, hz * 0.8, [0, -hy * 0.3, 0], 10), 0.9]];
  for (const k of [-1, 1]) {
    parts.push([cyl(1, 10, -hy, hy, [0, 0, k * hz * 0.8], 14), 0.85]);
    parts.push([cyl(1, 18, -hy * 0.6, hy * 0.2, [0, 0, k * hz * 0.8], 18), 0.6]);
  }
  const rm = Math.min(hx, hy) * 0.9;
  parts.push([cyl(0, rm, -hx, hx * 0.4, [0, 0, hz * 0.12], 20), 0.6]);
  parts.push([rbox([hx * 0.6, 0, hz * 0.12], [hx * 0.35, hy * 0.9, rm * 1.2], 4), 0.7]);
  return merge(parts);
}

/**
 * Spoiler. The plain one is an aerofoil blade across the car: rounded at the
 * leading edge, thinning to the trailing edge. A car can ask for the
 * "lid-panel" style instead (spoiler in shapes.json): a deep, flat panel
 * lying in the rear lid's slope (the shape's rot tilts it), wedge-shaped in
 * section (thick at the leading edge, thin at the trailing edge) and a little
 * narrower at the front, with a vented grille of horizontal slats across the
 * middle of its top and a small lip along the trailing edge.
 */
function spoiler(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  if (CAR.shapes?.spoiler?.style !== 'lid-panel') {
    return merge([
      rbox([0, 0, 0], [hx, hy, hz], Math.min(10, hy * 0.8), [10, 4, 12], (p, { u }) => {
        // thins toward the trailing edge
        p.y *= 1 - 0.6 * sm(-0.2, 1, u);
      }),
    ]);
  }
  const t = hy * 0.8; // half-thickness at the leading edge
  const parts: Part[] = [
    rbox([0, 0, 0], [hx, t, hz], Math.min(12, t * 0.8), [10, 4, 12], (p, { u, v }) => {
      // the underside rises toward the trailing edge: a wedge in section
      p.y += sm(0, -1, v) * ((u + 1) / 2) * t * 0.9;
      // narrower at the leading edge
      p.z *= 1 - 0.06 * sm(0.2, -1, u);
    }),
  ];
  // grille: a dark recess with horizontal slats running across the car, split by a centre bar
  const gx = -hx * 0.08;
  const gl = hx * 0.64;
  const gw = hz * 0.62;
  parts.push([box([gx, t + 0.8, 0], [gl, 1.2, gw]), 0.2]);
  const n = Math.max(2, Math.floor((2 * gl) / 10));
  for (let k = 0; k <= n; k++) {
    const x = gx - gl + (2 * gl * k) / n;
    parts.push([box([x, t + 2.2, 0], [1.4, 1.2, gw]), 0.95]);
  }
  parts.push([box([gx, t + 2.2, 0], [gl, 1.3, 1.6]), 0.95]);
  // trailing-edge lip
  parts.push(rbox([hx - 5, t + 2, 0], [5, 3, hz * 0.94], 2));
  return merge(parts);
}

/** Roll-over hoop across the car with a trim panel behind it. */
function rollHoop(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const tr = Math.min(hx * 0.45, 22);
  const L = hz - tr - 4;
  const rr = Math.min(70, L * 0.5);
  const top = hy - tr;
  const pts: THREE.Vector3[] = [new THREE.Vector3(-hx * 0.3, -hy, -L), new THREE.Vector3(-hx * 0.3, top - rr, -L)];
  for (let i = 1; i < 8; i++) {
    const a = Math.PI - (i * Math.PI) / 16;
    pts.push(new THREE.Vector3(-hx * 0.3, top - rr + rr * Math.sin(a), -L + rr + rr * Math.cos(a)));
  }
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 2 - (i * Math.PI) / 16;
    pts.push(new THREE.Vector3(-hx * 0.3, top - rr + rr * Math.sin(a), L - rr + rr * Math.cos(a)));
  }
  pts.push(new THREE.Vector3(-hx * 0.3, top - rr, L), new THREE.Vector3(-hx * 0.3, -hy, L));
  const c = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  return merge([
    [new THREE.TubeGeometry(c, 80, tr, 12, false), 1.15],
    [rbox([hx * 0.45, -hy * 0.25, 0], [hx * 0.5, hy * 0.72, hz * 0.95], 16), 0.55],
  ]);
}

/** Engine-bay cross member / subframe: front and rear rails, side rails, crossed braces, a bush at each corner. */
function subframe(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [
    rbox([-hx * 0.78, 0, 0], [hx * 0.22, hy, hz], 10, [1, 1, 4]),
    rbox([hx * 0.78, 0, 0], [hx * 0.22, hy, hz * 0.9], 10, [1, 1, 4]),
    rbox([0, 0, hz * 0.85], [hx, hy * 0.85, hz * 0.15], 8),
    rbox([0, 0, -hz * 0.85], [hx, hy * 0.85, hz * 0.15], 8),
    [beam([-hx * 0.6, -hz * 0.7], [hx * 0.6, hz * 0.7], 34, 34, hy * 1.2), 0.92],
    [beam([-hx * 0.6, hz * 0.7], [hx * 0.6, -hz * 0.7], 34, 34, hy * 1.2), 0.92],
  ];
  for (const x of [-1, 1]) for (const z of [-1, 1]) parts.push([cyl(1, 24, -hy * 1.1, hy * 1.1, [x * hx * 0.8, 0, z * hz * 0.86], 20), 0.32]);
  return merge(parts);
}

/** Heater / A-C box: main housing, blower scroll at one end, outlets on top, seams. */
function hvacBox(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const rb = Math.min(hx, hz * 0.32) * 0.95;
  const parts: Part[] = [
    rbox([0, -hy * 0.1, hz * 0.22], [hx, hy * 0.85, hz * 0.76], 24, [2, 3, 4]),
    [cyl(1, rb, -hy, hy * 0.55, [0, 0, -hz * 0.66], 32), 0.9],
    [cyl(1, rb * 0.5, -hy - 0.5, -hy * 0.8, [0, 0, -hz * 0.66], 24), 0.5],
    [rbox([0, -hy * 0.1, hz * 0.22], [hx * 1.01, hy * 0.86, 2.5], 20), 0.8],
  ];
  for (const z of [0.55, 0.05]) parts.push([rbox([hx * 0.25, hy * 0.82, z * hz], [hx * 0.5, hy * 0.18, hz * 0.14], 6), 0.85]);
  return merge(parts);
}

// --------------------------------------------------------------- cabin

/** Gear lever: console trim, leather boot, lever and knob. */
function gearLever(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const rb = Math.min(hx, hz) * 0.85;
  const rk = Math.min(hx, hz, hy * 0.3) * 0.55;
  const boot: [number, number][] = [[rb, -hy * 0.7], [rb * 0.85, -hy * 0.55], [rb * 0.9, -hy * 0.45], [rb * 0.6, -hy * 0.3], [rb * 0.65, -hy * 0.2], [rb * 0.35, -hy * 0.05], [rb * 0.3, hy * 0.05], [10, hy * 0.12], [8, hy * 0.15]];
  const knob = new THREE.SphereGeometry(rk, 24, 16);
  knob.scale(1, 1.25, 1);
  knob.translate(0, hy - rk * 1.25, 0);
  return merge([
    [rbox([0, -hy * 0.85, 0], [hx, hy * 0.15, hz], 10), 0.5],
    [lathe(1, boot), 0.35],
    [cyl(1, 6, hy * 0.1, hy - rk * 2, [0, 0, 0], 12), 1.3],
    [knob, 0.4],
  ]);
}

/** Parking brake lever: pivot at the rear, grip toward the front rising, release button at the tip. */
function handbrakeLever(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const g = merge([
    [rbox([0, 0, 0], [hx * 0.95, hy * 0.3, hz * 0.6], 8), 0.6],
    [rbox([-hx * 0.45, 0, 0], [hx * 0.5, hy * 0.42, hz * 0.9], 12), 0.35],
    [cyl(0, hz * 0.5, -hx, -hx * 0.9, [0, 0, 0], 16), 1.3],
  ]);
  // grip rises toward the front
  g.applyMatrix4(new THREE.Matrix4().makeShear(-(hy * 0.5) / hx, 0, 0, 0, 0, 0));
  return merge([g, [rbox([hx * 0.8, -hy * 0.55, 0], [hx * 0.2, hy * 0.4, hz], 6), 0.3]]);
}

/** Pedal box: a bracket across the top, clutch and brake pedals hanging from it, the floor-hinged throttle. */
function pedalBox(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const arm = (p: THREE.Vector3, { v }: UVW) => {
    p.x += (1 - (v + 1) / 2) * hx * 0.7;
  };
  const parts: Part[] = [[rbox([-hx * 0.5, hy * 0.85, 0], [hx * 0.5, hy * 0.15, hz], 6), 0.6]];
  for (const [z, w] of [[0.62, 30], [0.12, 40]] as [number, number][]) {
    parts.push([rbox([-hx * 0.45, hy * 0.05, z * hz], [6, hy * 0.75, 8], 3, [1, 6, 1], arm), 0.75]);
    parts.push(rbox([hx * 0.4, -hy * 0.7, z * hz], [7, 28, w], 5));
    for (let i = 0; i < 4; i++) parts.push([box([hx * 0.4 + 7, -hy * 0.7 - 18 + 12 * i, z * hz], [1, 2, w * 0.8]), 0.6]);
  }
  parts.push(rbox([hx * 0.3, -hy * 0.45, -0.62 * hz], [6, hy * 0.42, 28], 5, [1, 4, 1], (p, { v }) => {
    p.x += (v + 1) * 0.5 * hx * 0.25;
  }));
  parts.push([cyl(2, 8, -0.62 * hz - 30, -0.62 * hz + 30, [hx * 0.3, -hy * 0.9, 0], 12), 0.5]);
  return merge(parts);
}

/** Dash-top clock along +Y (face toward +Y): pod, bezel, dark face, hour marks and hands. */
function dashClock(R: number, L: number): Part[] {
  const face = L / 2 - 2;
  const parts: Part[] = [
    [lathe(1, [[0, -L / 2], [R * 0.8, -L / 2], [R, -L / 2 + 6], [R, L / 2 - 4], [0, L / 2 - 4]]), 0.5],
    [torus(1, R * 0.88, 3.2, L / 2 - 3, [0, 0, 0], 40), 1.3],
    [cyl(1, R * 0.86, L / 2 - 5, face, [0, 0, 0], 40), 0.12],
  ];
  parts.push(
    ...around(12, (i, ang) => {
      const g = new THREE.BoxGeometry(1.6, 1, i % 3 === 0 ? 7 : 4);
      g.translate(0, face + 0.4, R * 0.7);
      g.rotateY(ang);
      return g;
    }).map((g): Part => [g, 1.4]),
  );
  for (const [len, ang] of [[0.6, 0.6], [0.42, 2.4]]) {
    const g = new THREE.BoxGeometry(1.6, 0.8, R * len);
    g.translate(0, face + 1, (R * len) / 2);
    g.rotateY(ang);
    parts.push([g, 1.4]);
  }
  return parts;
}


// --------------------------------------------------------- doors and trim

/** Window regulator (thin across the car): two guide rails, the glass carrier between them, cable pulleys at the rail ends. */
function windowRegulator(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [];
  for (const k of [-1, 1]) {
    const x = k * hx * 0.55;
    const rail = rbox([x, 0, 0], [7, hy * 0.92, hz * 0.55], 3);
    // the rails lean rearward toward the top, like the glass
    rail.applyMatrix4(new THREE.Matrix4().makeShear(0, 0, 0.12, 0, 0, 0));
    parts.push([rail, 0.85]);
    for (const y of [-hy * 0.88, hy * 0.88]) parts.push([cyl(2, 13, -hz * 0.9, hz * 0.9, [x + 0.12 * y, y, 0], 20), 0.6]);
  }
  parts.push(rbox([0, hy * 0.35, 0], [hx * 0.72, 16, hz * 0.8], 5));
  parts.push([box([0, -hy * 0.1, -hz * 0.2], [hx * 0.5, 1.2, 1.2]), 0.4]);
  return merge(parts);
}

/** Door trim panel on the inside of a door: the panel, an armrest along it, a pull cup and a speaker grille. */
function doorTrim(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const inward = (s.center?.[1] ?? 1) >= 0 ? -1 : 1; // toward the middle of the car
  const parts: Part[] = [
    rbox([0, 0, 0], [hx, hy, hz], Math.min(hz * 0.9, 9), [6, 4, 1], (p, { u, v }) => {
      p.x *= 1 - 0.04 * sm(0.6, 1, v) * sm(0.2, -1, u);
    }),
    rbox([hx * 0.15, hy * 0.25, inward * (hz + 16)], [hx * 0.62, 18, 22], 12, [4, 2, 2]),
    [rbox([hx * 0.5, hy * 0.25, inward * (hz + 30)], [40, 10, 10], 6), 0.35],
  ];
  const grille = cyl(2, hy * 0.28, -1.5, 1.5, [-hx * 0.62, -hy * 0.45, 0], 36);
  grille.translate(0, 0, inward * (hz + 1));
  parts.push([grille, 0.3]);
  return merge(parts);
}

/** Centre console between the seats: rounded body, a storage lid seam, two cup holders at the front. */
function centreConsole(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [
    rbox([0, 0, 0], [hx, hy, hz], Math.min(30, hz * 0.4), [6, 3, 3], (p, { u, v }) => {
      // a little narrower at the top, rising slightly toward the rear
      p.z *= 1 - 0.08 * sm(0, 1, v);
      p.y += sm(-1, 1, u) * 10 * sm(0, 1, v);
    }),
    [box([hx * 0.35, hy + 9, 0], [hx * 0.4, 1, hz * 0.75]), 0.45],
  ];
  for (const x of [-hx * 0.45, -hx * 0.2]) parts.push([torus(1, hz * 0.32, 3, hy + 8, [x, 0, 0], 28), 0.35]);
  return merge(parts);
}

/** Floor mat: a thin rounded slab with a few ribs and a darker heel pad. */
function floorMat(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [rbox([0, 0, 0], [hx, hy, hz], Math.min(hy, 30), [4, 1, 4])];
  for (let i = 0; i < 5; i++) parts.push([box([-hx * 0.2 + i * hx * 0.18, hy, 0], [3, 1.2, hz * 0.8]), 0.8]);
  parts.push([box([-hx * 0.65, hy + 0.6, 0], [hx * 0.18, 1, hz * 0.55]), 0.55]);
  return merge(parts);
}

/** Sun visor: a padded panel with a vanity mirror underneath and a hinge rod along its front edge. */
function sunVisor(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  return merge([
    rbox([0, 0, 0], [hx, hy, hz], Math.min(hy * 0.9, 12), [3, 1, 3]),
    [box([hx * 0.1, -hy - 0.5, 0], [hx * 0.5, 0.8, hz * 0.45]), 0.25],
    [cyl(2, 5, -hz * 1.0, hz * 0.9, [-hx * 0.9, 0, 0], 10), 0.7],
  ]);
}

/** Glovebox lid on the dashboard face (+X): the lid, a handle recess, a lock. */
function gloveBox(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  return merge([
    rbox([0, 0, 0], [hx, hy, hz], Math.min(hx * 0.8, 14), [2, 3, 4]),
    [rbox([hx, hy * 0.45, 0], [3, 10, hz * 0.3], 3), 0.3],
    [cyl(0, 8, hx, hx + 3, [0, hy * 0.45, hz * 0.45], 16), 0.8],
  ]);
}

/** Sill scuff plate: a thin strip with fine ribs along it. */
function scuffPlate(s: Shape): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  const parts: Part[] = [rbox([0, 0, 0], [hx, hy, hz], Math.min(hy * 0.9, 4), [2, 1, 2])];
  for (let i = -2; i <= 2; i++) parts.push([box([0, hy, (i * hz) / 3], [hx * 0.92, 0.8, 1.2]), 1.2]);
  return merge(parts);
}

// --------------------------------------------------------- dispatch

/** Builds a cylinder form along +Y, then turns it to the shape's axis; `flip` points +Y outboard on the right side. */
function cylForm(s: Shape, build: (R: number, L: number) => Part[], flip = false): THREE.BufferGeometry {
  const g = merge(build(s.radius ?? 50, s.length ?? 100));
  if (flip && sideOf(s) < 0) g.rotateX(Math.PI);
  const axis = s.axis ?? 'z';
  return toAxis(g, axis === 'x' ? 0 : axis === 'y' ? 2 : 1);
}

/** Like cylForm but for a box shape standing upright (canister in a box). */
function uprightCanister(s: Shape, cap: boolean): THREE.BufferGeometry {
  const [hx, hy, hz] = halves(s);
  return merge(canister(Math.min(hx, hz), hy * 2, cap));
}

/** Shaped geometry for the general part forms, in scene metres, or null if `form` is not one of them. */
export function mechGeometry(s: Shape): THREE.BufferGeometry | null {
  let g: THREE.BufferGeometry;
  switch (s.form) {
    case 'module':
      g = moduleBox(s, true);
      break;
    case 'sensor':
      g = moduleBox(s, false);
      break;
    case 'relay-board':
      g = plugBoard(s, 24);
      break;
    case 'fuse-board':
      g = plugBoard(s, 11);
      break;
    case 'battery':
      g = battery(s);
      break;
    case 'control-panel':
      g = controlPanel(s);
      break;
    case 'reservoir':
      g = reservoir(s);
      break;
    case 'canister':
      g = s.type === 'cyl' ? cylForm(s, (R, L) => canister(R, L, true)) : uprightCanister(s, false);
      break;
    case 'heat-exchanger':
      g = heatExchanger(s);
      break;
    case 'filter-panel':
      g = filterPanel(s);
      break;
    case 'pulley-unit':
      g = cylForm(s, pulleyUnit);
      break;
    case 'damper-pulley':
      g = cylForm(s, damperPulley);
      break;
    case 'starter':
      g = cylForm(s, starter);
      break;
    case 'clutch':
      g = cylForm(s, clutch);
      break;
    case 'brake-disc':
      g = cylForm(s, brakeDisc, true);
      break;
    case 'hub':
      g = cylForm(s, hub, true);
      break;
    case 'spacer':
      g = cylForm(s, spacer, true);
      break;
    case 'caliper':
      g = caliper(s);
      break;
    case 'drive-shaft':
      g = cylForm(s, driveShaft);
      break;
    case 'rack':
      g = cylForm(s, rack);
      break;
    case 'gearbox':
      g = gearbox(s);
      break;
    case 'final-drive':
      g = finalDrive(s);
      break;
    case 'hydraulic-cylinder':
      g = hydraulicCylinder(s);
      break;
    case 'crankcase':
      g = crankcase(s);
      break;
    case 'oil-pan':
      g = oilPan(s);
      break;
    case 'intake-manifold':
      g = intakeManifold(s);
      break;
    case 'airbox':
      g = airbox(s);
      break;
    case 'throttle-body':
      g = cylForm(s, throttleBody);
      break;
    case 'accessory-belt':
      g = accessoryBelt(s);
      break;
    case 'timing-chain':
      g = timingChain(s);
      break;
    case 'coil-row':
      g = coilRow(s);
      break;
    case 'fuel-rail':
      g = fuelRail(s);
      break;
    case 'engine-carrier':
      g = engineCarrier(s);
      break;
    case 'tensioner': {
      // head toward the outside of the engine: up, unless the car gives a height (its crank
      // line, tensioner in shapes.json) below which the head points down
      const line = CAR.shapes?.tensioner?.headDownBelow;
      const up = line === undefined || (s.center?.[2] ?? 0) > line;
      g = cylForm(s, (R, L) => {
        const p = tensioner(R, L);
        if (!up) p.forEach((x) => (Array.isArray(x) ? x[0] : x).rotateX(Math.PI));
        return p;
      });
      break;
    }
    case 'cover-plate':
      g = cylForm(s, coverPlate);
      break;
    case 'shaft-seal':
      g = cylForm(s, shaftSeal);
      break;
    case 'catalyst':
      g = cylForm(s, catalyst);
      break;
    case 'muffler':
      g = muffler(s);
      break;
    case 'fuel-tank':
      g = fuelTank(s);
      break;
    case 'tank-pump':
      g = cylForm(s, tankPump);
      break;
    case 'electric-pump':
      g = electricPump(s);
      break;
    case 'hydraulic-unit':
      g = hydraulicUnit(s);
      break;
    case 'brake-booster':
      g = cylForm(s, brakeBooster);
      break;
    case 'ram':
      g = cylForm(s, ram);
      break;
    case 'folded-top':
      g = foldedTop(s);
      break;
    case 'top-latch':
      g = topLatch(s);
      break;
    case 'wiper-linkage':
      g = wiperLinkage(s);
      break;
    case 'spoiler':
      g = spoiler(s);
      break;
    case 'roll-hoop':
      g = rollHoop(s);
      break;
    case 'subframe':
      g = subframe(s);
      break;
    case 'hvac-box':
      g = hvacBox(s);
      break;
    case 'gear-lever':
      g = gearLever(s);
      break;
    case 'handbrake':
      g = handbrakeLever(s);
      break;
    case 'pedal-box':
      g = pedalBox(s);
      break;
    case 'dash-clock':
      g = cylForm(s, dashClock);
      break;
    case 'window-regulator':
      g = windowRegulator(s);
      break;
    case 'door-trim':
      g = doorTrim(s);
      break;
    case 'centre-console':
      g = centreConsole(s);
      break;
    case 'floor-mat':
      g = floorMat(s);
      break;
    case 'sun-visor':
      g = sunVisor(s);
      break;
    case 'glovebox':
      g = gloveBox(s);
      break;
    case 'scuff-plate':
      g = scuffPlate(s);
      break;
    default:
      return null;
  }
  g.scale(MM, MM, MM);
  return g;
}

/**
 * Tyre for a wheel shape, in scene metres, axis across the car (scene Z):
 * rounded shoulders, bulging sidewalls and three tread grooves, hollow where
 * the rim sits.
 */
export function tyreGeometry(s: Shape): THREE.BufferGeometry {
  const R = s.radius ?? 330;
  const L = s.length ?? 250;
  const ri = R * 0.69;
  const g6 = Math.min(6, R * 0.02);
  const pts: [number, number][] = [
    [ri, -L / 2 + L * 0.06],
    [R * 0.8, -L / 2],
    [R * 0.9, -L / 2 + 2],
    [R * 0.965, -L / 2 + L * 0.06],
    [R, -L / 2 + L * 0.15],
  ];
  for (const c of [-0.27, 0, 0.27]) pts.push([R, (c - 0.035) * L], [R - g6, (c - 0.025) * L], [R - g6, (c + 0.025) * L], [R, (c + 0.035) * L]);
  pts.push([R, L / 2 - L * 0.15], [R * 0.965, L / 2 - L * 0.06], [R * 0.9, L / 2 - 2], [R * 0.8, L / 2], [ri, L / 2 - L * 0.06], [ri, -L / 2 + L * 0.06]);
  const g = new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(r * MM, y * MM)),
    72,
  );
  g.rotateX(Math.PI / 2);
  return g;
}

/** A pipe or line along `pts` (scene metres) with a fitting at each end. */
export function lineGeometry(pts: THREE.Vector3[], radius: number): THREE.BufferGeometry {
  const c = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.12);
  const parts: Part[] = [new THREE.TubeGeometry(c, Math.max(8, pts.length * 10), radius, 10)];
  for (const t of [0, 1]) {
    const len = radius * 3;
    const g = new THREE.CylinderGeometry(radius * 1.4, radius * 1.4, len, 12);
    const tan = c.getTangentAt(t).normalize();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan));
    const p = c.getPointAt(t).addScaledVector(tan, (t === 0 ? 1 : -1) * len * 0.4);
    g.translate(p.x, p.y, p.z);
    parts.push([g, 0.75]);
  }
  return merge(parts);
}
