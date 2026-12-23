// Shaped stand-ins for shapes that carry a "form": doors, seats, the steering wheel, dashboard,
// instrument cluster, cylinder banks, tailpipes, head and tail lights, control arms (boxes) and the
// suspension struts (cylinders); plus the five-spoke wheel rims.
// Each form is drawn inside the shape's own box or cylinder (center, size or radius/length, rot), so
// bounding boxes, picking, labels and the data pipeline are unchanged.
//
// Local axes before the shape is placed: X = car x (rearward), Y = car z (up),
// Z = car y (toward the left/driver side). Work is in millimetres and scaled
// to scene metres at the end. Shapes are stylized, not measured.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Shape } from '../types';
import { MM } from '../coords';
import { CAR, type DoorShape } from '../carIdentity';

/** Smoothstep from a to b (a may be greater than b for a falling edge). */
export function sm(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Normalised coordinates of a vertex on the undeformed block: -1..1 on each axis. */
export interface UVW {
  u: number;
  v: number;
  w: number;
}

/**
 * A subdivided box with rounded edges, then bent by `warp`. Vertices are
 * merged so the normals come out smooth across the rounded edges.
 */
export function block(
  hx: number,
  hy: number,
  hz: number,
  radius: number,
  seg: [number, number, number],
  warp?: (p: THREE.Vector3, n: UVW) => void,
): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.BoxGeometry(2 * hx, 2 * hy, 2 * hz, ...seg);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const r = Math.min(radius, hx * 0.95, hy * 0.95, hz * 0.95);
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const n = { u: p.x / hx, v: p.y / hy, w: p.z / hz };
    q.set(
      THREE.MathUtils.clamp(p.x, -(hx - r), hx - r),
      THREE.MathUtils.clamp(p.y, -(hy - r), hy - r),
      THREE.MathUtils.clamp(p.z, -(hz - r), hz - r),
    );
    d.subVectors(p, q);
    if (d.lengthSq() > 1e-9) p.copy(q).addScaledVector(d.normalize(), r);
    warp?.(p, n);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Linear interpolation in a table of [x, y] points sorted by x. */
export function lerpTable(t: [number, number][], x: number): number {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) {
      const [x0, y0] = t[i - 1];
      const [x1, y1] = t[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return t[t.length - 1][1];
}

/**
 * A plain door for a car that describes none (shapes.json in the car folder):
 * a flat panel with evenly rounded corners. See DoorShape in carIdentity.ts
 * for what a car can say about its own.
 */
const PLAIN_DOOR: Required<DoorShape> = {
  tuck: [[-1, 0], [1, 0]],
  corners: { frontTop: 40, rearTop: 40, rearBottom: 40, frontBottom: 40 },
  rearSlant: 0,
  topFrontCut: 0,
  crown: 0,
};

/**
 * Front door: a thin panel with fully rounded edges. The car's own table
 * (door in shapes.json) can make the skin follow the body side's curve (tuck)
 * with a crown front to back, give each outline corner its own radius, slant
 * the rear edge forward toward the bottom to clear the rear wheel arch, and
 * cut the top front corner back to the mirror and window frame. The box gives
 * the door's outline extents.
 */
function door(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [1200, 24, 600];
  const hx = lx / 2;
  const hy = lz / 2;
  const hz = ly / 2;
  // +1 when the door is on the car's left, so "outward" is +Z.
  const side = (s.center?.[1] ?? 1) >= 0 ? 1 : -1;
  const d = { ...PLAIN_DOOR, ...CAR.shapes?.door };
  // Pull the corners of the outline in onto arcs, keeping the mesh in order.
  const roundCorner = (p: THREE.Vector3) => {
    const sx = p.x >= 0 ? 1 : -1;
    const sy = p.y >= 0 ? 1 : -1;
    const r = sx < 0 ? (sy > 0 ? d.corners.frontTop : d.corners.frontBottom) : sy > 0 ? d.corners.rearTop : d.corners.rearBottom;
    const cx = sx * (hx - r);
    const cy = sy * (hy - r);
    const dx = (p.x - cx) * sx;
    const dy = (p.y - cy) * sy;
    if (dx <= 0 || dy <= 0) return;
    const k = Math.max(dx, dy) / Math.hypot(dx, dy);
    p.x = cx + sx * dx * k;
    p.y = cy + sy * dy * k;
  };
  const shapeAt = (p: THREE.Vector3, { u, v }: UVW) => {
    roundCorner(p);
    // rear edge comes forward toward the bottom
    p.x -= sm(-0.3, 1, u) * d.rearSlant * lz * sm(0.4, -1, v);
    // top front corner cut back to the mirror / window frame
    p.x += sm(0.55, 1, v) * sm(-0.55, -1, u) * d.topFrontCut * lx;
    // the skin follows the side's curve, crowned front to back
    p.z -= side * (lerpTable(d.tuck, v) + d.crown * u * u);
  };
  // edge radius as big as the thickness allows: a fully rounded edge all round
  return merge([block(hx, hy, hz, hz, [48, 28, 3], shapeAt)]);
}

/** Seat cushion: side bolsters, a dished centre, a rolled front edge and a narrower frame underneath. */
function cushion(s: Shape, bolster: number): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [520, 500, 170];
  return block(lx / 2, lz / 2, ly / 2, Math.min(40, lz * 0.3), [16, 8, 18], (p, { u, v, w }) => {
    const top = sm(0.1, 1, v);
    const aw = Math.abs(w);
    p.y += top * (sm(0.55, 0.92, aw) * bolster - 12 * (1 - w * w) * (1 - u * u) - sm(-0.6, -1, u) * 14);
    // Rear sits lower than the front (the forward end is -x).
    p.y -= ((u + 1) / 2) * 20;
    p.z *= 1 - 0.24 * sm(-0.3, -0.65, v);
  });
}

/**
 * Backrest with an integrated head restraint: shoulders taper, the top narrows
 * into the restraint, the front face has side bolsters and a lumbar bulge.
 * The forward face is -x; the shape's rot reclines it.
 */
function backrest(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [130, 500, 620];
  return block(lx / 2, lz / 2, ly / 2, Math.min(45, lx * 0.4), [8, 26, 18], (p, { u, v, w }) => {
    const aw = Math.abs(w);
    const head = sm(0.5, 0.66, v);
    p.z *= 1 - 0.08 * sm(0.05, 0.5, v) - 0.42 * head;
    const front = sm(0.1, 1, -u);
    p.x -= front * sm(0.5, 0.9, aw) * 55 * (1 - sm(0.4, 0.58, v));
    p.x -= front * 14 * Math.exp(-(((v + 0.35) / 0.25) ** 2)) * (1 - w * w);
    p.x *= 1 - 0.22 * head;
    p.x += sm(0.1, 1, u) * 10 * (1 - w * w) * (1 - v * v);
  });
}

/** A part and how light it is drawn: 1 = the shape's colour, lower = darker (dial faces, vents). */
export type Part = THREE.BufferGeometry | [THREE.BufferGeometry, number];

/**
 * Merge parts into one geometry and free the parts. Each part gets a vertex
 * colour from its shade, which the material multiplies with the shape's
 * colour (Systems.tsx turns vertex colours on when the attribute is there).
 */
export function merge(parts: Part[]): THREE.BufferGeometry {
  const clean = parts.map((part) => {
    const [g, shade] = Array.isArray(part) ? part : [part, 1];
    const c = g.index ? g.toNonIndexed() : g;
    if (c !== g) g.dispose();
    c.deleteAttribute('uv');
    if (!c.getAttribute('normal')) c.computeVertexNormals();
    // a part that already carries vertex colours (merged earlier) keeps them unless given a shade
    if (!c.getAttribute('color') || Array.isArray(part)) {
      const n = c.getAttribute('position').count;
      c.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(shade), 3));
    }
    return c;
  });
  const g = mergeGeometries(clean) ?? clean[0];
  clean.forEach((c) => c !== g && c.dispose());
  return g;
}

/** A ring (torus) facing along local X, centred at (x, y, z). */
export function ring(radius: number, tube: number, x: number, y: number, z: number, seg = 48): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(radius, tube, 12, seg);
  g.rotateY(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/** A flat disc facing along local X. */
export function disc(radius: number, depth: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, depth, 40);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/**
 * Three-spoke steering wheel in the plane across the car (local Y-Z), facing
 * the driver along +X. The airbag boss sits forward of the rim (a dished
 * wheel); the spokes are at 3, 9 and 6 o'clock. The shape's rot tilts it to
 * the column angle.
 */
function steeringWheel(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [90, 380, 380];
  const R = Math.min(ly, lz) / 2 - 16;
  const tube = 16;
  const dish = Math.min(lx / 2 - 6, 30);
  const parts: Part[] = [[ring(R, tube, dish * 0.4, 0, 0, 72), 0.62]];
  // Airbag boss: rounded, slightly wider than tall, sitting forward of the rim.
  const boss = block(26, 62, 70, 22, [4, 8, 8], (p, { u, v }) => {
    p.x += sm(-1, 1, u) * 6 * (1 - v * v);
  });
  boss.translate(-dish, -6, 0);
  parts.push(boss);
  // Spokes from the boss out to the rim: left and right (drooping a little) and down.
  for (const deg of [96, -96, 180]) {
    const len = R - 66;
    const a = THREE.MathUtils.degToRad(deg);
    const g = block(13, len / 2, 24, 9, [2, 6, 2], (p, { v }) => {
      p.z *= 1 - 0.3 * sm(-1, 1, v);
    });
    // runs along +Y from the boss to the rim, then turned about the wheel axis (X)
    g.translate(-dish * 0.3, 60 + len / 2, 0);
    g.rotateX(a);
    parts.push([g, 0.85]);
  }
  return merge(parts);
}

/**
 * Dashboard: the top falls away toward the cabin, the face wraps forward
 * toward the doors, knee recesses either side of a full-height centre stack
 * (the climate panel sits on its face), and a vent bezel above the panel.
 */
function dashboard(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [260, 1560, 220];
  const hx = lx / 2;
  const hy = lz / 2;
  const hz = ly / 2;
  const body = block(hx, hy, hz, 30, [10, 10, 40], (p, { u, v, w }) => {
    const face = sm(-0.2, 1, u);
    const aw = Math.abs(w);
    const stack = 1 - sm(0.13, 0.21, aw);
    p.y -= sm(-1, 1, u) * 32 * sm(-0.2, 1, v);
    p.x -= face * aw * aw * 75;
    p.x -= face * sm(0.25, -0.55, v) * 95 * (1 - stack);
    p.x -= face * stack * 20;
    p.y -= sm(0.75, 1, aw) * 18 * sm(0, 1, v);
  });
  // Centre vents: a low bezel on the stack face above the climate panel.
  const vents = block(8, 22, 95, 6, [2, 2, 6]);
  vents.translate(hx - 20 - 2, hy * 0.25, 0);
  // Outer vents: round bezels at each end of the face.
  const outer = [-1, 1].map((side) => ring(34, 7, hx - 2 - 0.85 * 0.85 * 75, hy * 0.2, side * hz * 0.85));
  return merge([body, [vents, 0.3], ...outer.map((o): Part => [o, 0.4])]);
}

/**
 * Instrument cluster: five round dials in a row, the rev counter in the
 * middle and largest, faces toward the driver (+X) under a cowl that hoods
 * the top.
 */
function cluster(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [120, 380, 110];
  const hx = lx / 2;
  const hy = lz / 2;
  const hz = ly / 2;
  const housing = block(hx, hy, hz, 20, [8, 10, 16], (p, { u, v, w }) => {
    // only the very top reaches back over the dials (the cowl); the face below it is set in
    p.x += sm(0.72, 1, v) * sm(-0.2, 1, u) * 24;
    p.x -= sm(0.7, 0.4, v) * sm(0.1, 1, u) * 16;
    p.y += (1 - w * w) * 8 * sm(0, 1, v);
  });
  const face = hx - 16;
  const cy = -hy * 0.08;
  const parts: Part[] = [housing];
  // rev counter in the middle, then speedometer / oil, then the outer pair; neighbours overlap slightly
  const dials: [number, number][] = [[0, 0.82], [0.42, 0.7], [-0.42, 0.7], [0.78, 0.6], [-0.78, 0.6]];
  for (const [at, r] of dials) {
    const rad = r * hy;
    parts.push([disc(rad - 3, 4, face, cy, at * hz), 0.22]);
    parts.push([ring(rad, 3.5, face + 3, cy, at * hz, 48), 1.25]);
  }
  return merge(parts);
}

/** A cylinder along local Y from y0 to y1, centred on the Y axis. */
export function post(radius: number, y0: number, y1: number, seg = 28): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, y1 - y0, seg);
  g.translate(0, (y0 + y1) / 2, 0);
  return g;
}

/** A coil spring along local Y: `turns` turns of wire of radius `wire` on a coil of radius `coil`. */
function coilSpring(coil: number, wire: number, y0: number, y1: number, turns: number): THREE.BufferGeometry {
  class Helix extends THREE.Curve<THREE.Vector3> {
    constructor() {
      super();
    }
    getPoint(t: number, out = new THREE.Vector3()): THREE.Vector3 {
      const a = t * turns * Math.PI * 2;
      return out.set(coil * Math.cos(a), y0 + (y1 - y0) * t, coil * Math.sin(a));
    }
  }
  return new THREE.TubeGeometry(new Helix(), Math.ceil(turns * 40), wire, 8, false);
}

/**
 * Spring strut along local Y (up), within the cylinder's radius and length:
 * damper tube at the bottom with its mounting clamp, chrome piston rod, a
 * coil spring between two spring seats, and the top mount.
 */
function strut(s: Shape): THREE.BufferGeometry {
  const R = s.radius ?? 60;
  const L = s.length ?? 400;
  const b = -L / 2;
  const t = L / 2;
  const lowerSeat = b + 0.34 * L;
  const upperSeat = t - 0.11 * L;
  const bodyTop = b + 0.58 * L;
  const wire = Math.max(6, 0.12 * R);
  return merge([
    [post(0.5 * R, b, b + 0.08 * L), 0.6], // clamp to the wheel carrier
    [post(0.4 * R, b + 0.08 * L, bodyTop), 0.72], // damper tube
    [post(Math.max(6, 0.13 * R), bodyTop, upperSeat), 1.35], // piston rod
    [post(0.24 * R, upperSeat - 0.16 * L, upperSeat), 0.45], // bump stop / dust boot
    [post(0.96 * R, lowerSeat - 6, lowerSeat), 0.8], // lower spring seat
    [post(0.96 * R, upperSeat, upperSeat + 7), 0.8], // upper spring seat
    [post(0.68 * R, t - 0.07 * L, t), 0.5], // top mount
    coilSpring(0.8 * R - wire * 0.2, wire, lowerSeat + wire, upperSeat - wire, 5.5),
  ]);
}

/**
 * Three horizontally opposed cylinders of one bank, side by side along the
 * car, each barrel pointing out from the crankcase with a cylinder head at its
 * outer end (local Z points toward the car's left; the bank's side decides
 * which end is outer).
 */
function boxerBank(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [540, 284, 250];
  const hz = ly / 2;
  const side = (s.center?.[1] ?? 1) >= 0 ? 1 : -1;
  const pitch = lx / 3;
  const r = Math.min(pitch * 0.42, (lz / 2) * 0.85);
  const joint = -hz + 2 * hz * 0.66; // barrel / head split, measured from the inner end
  const parts: Part[] = [];
  for (const k of [-1, 0, 1]) {
    const x = k * pitch;
    const barrel = post(r, -hz, joint, 36);
    const head = post(r * 1.08, joint, hz - 10, 36);
    const cap = post(r * 0.9, hz - 10, hz, 36);
    const lip = new THREE.TorusGeometry(r * 1.02, 5, 8, 40);
    lip.rotateX(Math.PI / 2);
    lip.translate(0, joint, 0);
    for (const [g, shade] of [[barrel, 1], [head, 0.82], [cap, 0.7], [lip, 0.6]] as [THREE.BufferGeometry, number][]) {
      // along Y -> along Z, flipped so the head sits at the outer side
      g.rotateX(side * Math.PI / 2);
      g.translate(x, 0, 0);
      parts.push([g, shade]);
    }
  }
  return merge(parts);
}

/**
 * A pair of round tailpipes side by side across the car, pointing rearward
 * (+X), each with a rolled lip and a dark opening at its rear end.
 */
function tailpipes(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [130, 230, 90];
  const hx = lx / 2;
  const hz = ly / 2;
  const r = Math.min(lz / 2 * 0.96, hz / 2 - 3);
  // the two pipes of a pair sit close together, about 10 mm apart
  const c = r + 5;
  const parts: Part[] = [];
  for (const z of [-c, c]) {
    parts.push([disc(r, lx - 4, -2, 0, z), 1.1]);
    parts.push([ring(r - 3, 3.5, hx - 4, 0, z, 40), 1.3]);
    parts.push([disc(r - 6, 2, hx - 3, 0, z), 0.12]);
  }
  return merge(parts);
}

/**
 * Headlight: a slightly domed lens over a housing that tapers into the
 * fender. The car's own table (headlight in shapes.json) gives the lens its
 * outline along its length (half-width as a fraction of the box's, u = -1 at
 * the low front tip, +1 at the high rear end) and can bank it so the outer
 * edge sits a little lower, like the fender top; without one the lens is a
 * plain rounded rectangle. The shape's rot lays it on the slope of the fender
 * (local +Y is the lens normal).
 */
function headlight(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [330, 230, 160];
  const hx = lx / 2;
  const hy = lz / 2;
  const hz = ly / 2;
  const side = (s.center?.[1] ?? 1) >= 0 ? 1 : -1;
  const own = CAR.shapes?.headlight;
  const shape: [number, number][] = own?.outline ?? [[-1, 1], [1, 1]];
  const bank = own?.bank ?? 0; // outer edge lower by this slope
  const top = hy - 14; // lens surface at the centre, below the dome
  const outline = (p: THREE.Vector3, u: number) => {
    p.z *= lerpTable(shape, u);
  };
  const lens = block(hx, 7, hz, 6, [24, 2, 16], (p, { u, v, w }) => {
    outline(p, u);
    p.y += sm(-1, 1, v) * 10 * (1 - u * u) * (1 - w * w);
    p.y -= side * bank * p.z;
  });
  lens.translate(0, top - 7, 0);
  const housingTop = top - 14;
  const housingH = (housingTop + hy * 0.75) / 2;
  const housing = block(hx * 0.97, housingH, hz * 0.97, 24, [16, 4, 12], (p, { u, v }) => {
    outline(p, u);
    const deep = sm(0.2, -1, v);
    p.z *= 1 - 0.18 * deep;
    p.x *= 1 - 0.1 * deep;
    p.y -= side * bank * p.z;
  });
  housing.translate(0, housingTop - housingH, 0);
  return merge([[lens, 1.3], [housing, 0.5]]);
}

/** The car's own tail light (taillight in shapes.json), see CarShapes in carIdentity.ts. */
type TaillightTable = NonNullable<NonNullable<typeof CAR.shapes>['taillight']>;

/** Body surface x (normalised) at `a` across the band and `f` (0 bottom .. 1 top) up it. */
function taillightSurface(t: TaillightTable, a: number, f: number): number {
  const rows = t.band.length;
  let i = 0;
  while (i < rows - 2 && a > t.band[i + 1][0]) i++;
  const a0 = t.band[i][0];
  const a1 = t.band[i + 1][0];
  const ta = Math.min(1, Math.max(0, (a - a0) / (a1 - a0)));
  const at = (r: number[]) => {
    const x = Math.min(1, Math.max(0, f)) * (r.length - 1);
    const j = Math.min(r.length - 2, Math.floor(x));
    return r[j] + (r[j + 1] - r[j]) * (x - j);
  };
  return at(t.surface[i]) * (1 - ta) + at(t.surface[i + 1]) * ta;
}

/**
 * Tail light: a bright lens over a dark housing set into the body. With the
 * car's own table the light is a band swept across the car (band: its bottom
 * and top by position, inner end first) whose lens lies on the body's surface
 * (surface); without one it is a plain rounded lamp filling the shape's box,
 * lens at the rear.
 */
function taillight(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [490, 355, 135];
  const hx = lx / 2;
  const hy = lz / 2;
  const hz = ly / 2;
  const side = (s.center?.[1] ?? 1) >= 0 ? 1 : -1;
  const own = CAR.shapes?.taillight;
  if (!own) {
    const lens = block(6, hy, hz, 5, [2, 6, 12]);
    lens.translate(hx - 6, 0, 0);
    const housing = block(hx - 6, hy * 0.92, hz * 0.94, Math.min(14, hy * 0.4), [4, 6, 10]);
    housing.translate(-6, 0, 0);
    return merge([[lens, 1.3], [housing, 0.45]]);
  }
  const low = own.band.map((r): [number, number] => [r[0], r[1]]);
  const high = own.band.map((r): [number, number] => [r[0], r[2]]);
  // depth: 0 at the lens surface, positive going into the body (mm)
  const sweep = (d0: number, d1: number) =>
    block(hx, hy, hz, 8, [2, 8, 30], (p, { u, v, w }) => {
      const a = side * w; // across the car, inner end first
      const t = (u + 1) / 2;
      const f = (v + 1) / 2;
      p.x = taillightSurface(own, a, f) * hx - (d1 + (d0 - d1) * t);
      const lo = lerpTable(low, a);
      const hi = lerpTable(high, a);
      p.y = (lo + (hi - lo) * f) * hy;
      // a little crown on the lens across its height
      if (d0 === 0) p.x += 3 * (1 - v * v);
    });
  return merge([
    [sweep(0, 10), 1.3],
    [sweep(10, 85), 0.45],
  ]);
}



/** A beam of rectangular section from a to b in the local X-Z plane, tapering from w0 to w1 wide. */
export function beam(a: [number, number], b: [number, number], w0: number, w1: number, h: number): THREE.BufferGeometry {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const d = Math.hypot(dx, dz);
  const g = block(d / 2, h / 2, w0 / 2, Math.min(8, h * 0.3), [6, 2, 2], (p, { u }) => {
    p.z *= 1 + (w1 / w0 - 1) * ((u + 1) / 2);
  });
  g.rotateY(Math.atan2(-dz, dx));
  g.translate((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2);
  return g;
}

/**
 * Lower control arm: an A-shaped (wishbone) forging. Two rubber-bushed eyes
 * on the body side, one toward the front and one toward the rear, two beams
 * meeting at the ball joint on the wheel side, with a web between them near
 * the joint. The same arm is used at all four corners.
 */
function controlArm(s: Shape): THREE.BufferGeometry {
  const [lx, ly, lz] = s.size ?? [330, 300, 50];
  const hx = lx / 2;
  const hy = lz / 2;
  const hz = ly / 2;
  const side = (s.center?.[1] ?? 1) >= 0 ? 1 : -1; // +1: wheel side is +Z
  const eye = Math.min(hy, 28);
  const inner = -side * (hz - eye);
  const front: [number, number] = [-(hx - eye * 1.2), inner];
  const rear: [number, number] = [hx - eye * 1.2, inner];
  const joint = Math.min(32, hy * 1.2);
  const apex: [number, number] = [0, side * (hz - joint)];
  const parts: Part[] = [
    beam(front, apex, 30, 40, hy * 1.4),
    beam(rear, apex, 30, 40, hy * 1.4),
  ];
  // Web between the beams over the outer 40% toward the joint.
  const web = new THREE.Shape();
  const at = (p: [number, number], t: number): [number, number] => [apex[0] + (p[0] - apex[0]) * t, apex[1] + (p[1] - apex[1]) * t];
  const wf = at(front, 0.42);
  const wr = at(rear, 0.42);
  web.moveTo(apex[0], apex[1]);
  web.lineTo(wf[0], wf[1]);
  web.lineTo(wr[0], wr[1]);
  web.closePath();
  const plate = new THREE.ExtrudeGeometry(web, { depth: hy * 0.6, bevelEnabled: false });
  plate.rotateX(Math.PI / 2); // shape Y -> local Z, extrusion -> -Y
  plate.translate(0, hy * 0.3, 0);
  parts.push([plate, 0.9]);
  // Bushing eyes, axis along the car: steel sleeve with a dark rubber core.
  for (const [x, z] of [front, rear]) {
    const sleeve = new THREE.CylinderGeometry(eye, eye, eye * 2.2, 24);
    sleeve.rotateZ(Math.PI / 2);
    sleeve.translate(x, 0, z);
    const core = new THREE.CylinderGeometry(eye * 0.55, eye * 0.55, eye * 2.2 + 6, 16);
    core.rotateZ(Math.PI / 2);
    core.translate(x, 0, z);
    parts.push([sleeve, 0.95], [core, 0.3]);
  }
  // Ball joint housing, upright, with its stud on top.
  parts.push([post(joint, -hy, hy * 0.6), 0.85]);
  parts.push([post(joint * 0.4, hy * 0.6, hy), 0.6]);
  return merge(parts);
}

/**
 * Five-spoke rim for a wheel shape, in scene metres, axis across the car
 * (scene Z) like the tyre: rim lip, five tapered spokes and a hub with a
 * centre cap on each face, standing just proud of the tyre's sidewall. Drawn
 * with vertex colours (spokes light, centre cap dark).
 */
export function wheelRim(s: Shape): THREE.BufferGeometry {
  const R = s.radius ?? 330;
  const L = s.length ?? 250;
  const rim = R * 0.7;
  const parts: Part[] = [];
  for (const face of [-1, 1]) {
    const z = face * (L / 2 + 2);
    const lip = new THREE.TorusGeometry(rim - 8, 9, 10, 64);
    lip.translate(0, 0, z);
    parts.push(lip);
    // open between the spokes, so the brake disc and caliper show through
    const hub = new THREE.CylinderGeometry(R * 0.2, R * 0.22, 20, 40);
    hub.rotateX(Math.PI / 2);
    hub.translate(0, 0, z - face * 4);
    parts.push(hub);
    const cap = new THREE.CylinderGeometry(R * 0.09, R * 0.09, 6, 32);
    cap.rotateX(Math.PI / 2);
    cap.translate(0, 0, z + face * 7);
    parts.push([cap, 0.4]);
    const r0 = R * 0.17;
    const len = rim - 10 - r0;
    for (let k = 0; k < 5; k++) {
      const spoke = block(R * 0.085, len / 2, 9, 6, [2, 6, 2], (p, { v }) => {
        p.x *= 1 - 0.38 * sm(-1, 1, v); // narrower toward the lip
        p.z -= face * 5 * sm(-1, 1, v); // and set back a little toward the lip
      });
      spoke.translate(0, r0 + len / 2, z);
      spoke.rotateZ((k * 2 * Math.PI) / 5);
      parts.push(spoke);
    }
  }
  const g = merge(parts);
  g.scale(MM, MM, MM);
  return g;
}

/** Shaped geometry for a box or cylinder shape with a form, in scene metres, or null. */
export function formGeometry(s: Shape): THREE.BufferGeometry | null {
  let g: THREE.BufferGeometry;
  switch (s.form) {
    case 'steering-wheel':
      g = steeringWheel(s);
      break;
    case 'dashboard':
      g = dashboard(s);
      break;
    case 'cluster':
      g = cluster(s);
      break;
    case 'door':
      g = door(s);
      break;
    case 'seat':
      g = cushion(s, 50);
      break;
    case 'rear-seat':
      g = cushion(s, 22);
      break;
    case 'backrest':
      g = backrest(s);
      break;
    case 'boxer-bank':
      g = boxerBank(s);
      break;
    case 'tailpipes':
      g = tailpipes(s);
      break;
    case 'headlight':
      g = headlight(s);
      break;
    case 'control-arm':
      g = controlArm(s);
      break;
    case 'taillight':
      g = taillight(s);
      break;
    case 'strut': {
      // built along local Y; turned to the cylinder's axis like a plain cylinder
      g = strut(s);
      const axis = s.axis ?? 'z';
      if (axis === 'x') g.rotateZ(Math.PI / 2);
      else if (axis === 'y') g.rotateX(Math.PI / 2);
      break;
    }
    default:
      return null;
  }
  g.scale(MM, MM, MM);
  return g;
}
