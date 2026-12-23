// The drawn body: a lofted shell built from side-profile and plan-view curves,
// scaled to the car's overall dimensions. It is deliberately plain. The shell
// is split into panels (hood, rear lid, bumpers, floor) so views can lift them
// off.
//
// The curves come from the car folder (body.json, see BodyTables in
// carIdentity.ts). A car without one gets genericBody(): a plain closed car
// worked out from the vehicle's dimensions alone.
//
// To use a real model instead, see CarBody.tsx (vehicle.bodyModel).
import * as THREE from 'three';
import type { PanelName, Vehicle } from '../types';
import { MM } from '../coords';
import { CAR, type BodyTables, type Key, type Station } from '../carIdentity';

type Pt = [number, number];

/** Monotone cubic interpolation through key points (no overshoot). */
function curve(pts: Pt[]): (x: number) => number {
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        m[i] = t * a * d[i];
        m[i + 1] = t * b * d[i];
      }
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

export interface BodyProfile {
  x0: number;
  x1: number;
  halfWidth(x: number): number;
  bottom(x: number): number;
  shoulder(x: number): number;
  centre(x: number): number;
  archHeight(x: number): number;
  wellInner(x: number): number;
  /** how quickly the top rises from the shoulder to the centre line */
  topRise: number;
}

/**
 * A plain closed car for a car folder with no body.json: nose, bonnet, a roof
 * over the middle and a tail, every height a fraction of the car's height. No
 * windshield is drawn; the roof is part of the shell.
 */
export function genericBody(v: Vehicle): BodyTables {
  const h = (k: number) => Math.round(v.height * k);
  return {
    curves: {
      halfWidth: [
        ['f', 1, 0.7],
        ['f', 0.8, 0.9],
        ['c', 0, 0.98],
        ['c', 0.5, 1],
        ['c', 1, 0.98],
        ['r', 0.8, 0.9],
        ['r', 1, 0.7],
      ],
      bottom: [
        ['f', 1, h(0.2)],
        ['f', 0.6, h(0.13)],
        ['c', 0, h(0.12)],
        ['c', 1, h(0.12)],
        ['r', 0.6, h(0.13)],
        ['r', 1, h(0.2)],
      ],
      shoulder: [
        ['f', 1, h(0.42)],
        ['f', 0.6, h(0.52)],
        ['c', 0, h(0.56)],
        ['c', 0.3, h(0.62)],
        ['c', 1, h(0.62)],
        ['r', 0.6, h(0.6)],
        ['r', 1, h(0.5)],
      ],
      centre: [
        ['f', 1, h(0.42)],
        ['f', 0.5, h(0.54)],
        ['c', 0, h(0.58)],
        ['c', 0.22, h(0.64)],
        ['c', 0.42, v.height],
        ['c', 0.85, v.height],
        ['c', 1, h(0.76)],
        ['r', 0.4, h(0.64)],
        ['r', 1, h(0.52)],
      ],
      topRise: 3,
    },
    openings: {
      hood: [['f', 0.75], ['c', 0.2]],
      rearLid: [['r', 0.2], ['r', 0.85]],
    },
    panels: {
      cabinInset: 0,
      hoodWidth: 0.8,
      rearLidWidth: 0.7,
      frontBumperTop: h(0.42),
      rearBumperTop: h(0.48),
    },
  };
}

const tables = new WeakMap<Vehicle, BodyTables>();

/** The car's own body tables, or the generic ones. */
export function bodyTables(v: Vehicle): BodyTables {
  let t = tables.get(v);
  if (!t) {
    t = CAR.body ?? genericBody(v);
    tables.set(v, t);
  }
  return t;
}

/** A place along the car, mm behind the front axle. */
function at(v: Vehicle, [where, k]: Station): number {
  if (where === 'f') return -v.frontOverhang * k;
  if (where === 'r') return v.wheelbase + v.rearOverhang * k;
  return v.wheelbase * k;
}

/** How far the wheel arches stand off the tyres, and the wheel wells off the tyres' inner faces, mm. */
function arches(t: BodyTables): { front: number; rear: number; well: number } {
  return { front: 60, rear: 60, well: 60, ...t.arches };
}

/**
 * Profile curves through the tables' key points. The key points are placed by
 * overhang and wheelbase and the widths by the car's width, so the overall box
 * always matches the vehicle record.
 */
export function bodyProfile(v: Vehicle): BodyProfile {
  const t = bodyTables(v);
  const x0 = -v.frontOverhang;
  const x1 = v.wheelbase + v.rearOverhang;
  const wb = v.wheelbase;
  const W = v.width / 2;
  const along = (keys: Key[], scale = 1) => curve(keys.map(([where, k, value]): Pt => [at(v, [where, k]), scale === 1 ? value : scale * value]));

  const halfWidth = along(t.curves.halfWidth, W);
  const bottom = along(t.curves.bottom);
  const shoulder = along(t.curves.shoulder);
  const centre = along(t.curves.centre);

  const arch = arches(t);
  const frontArchR = v.frontTyreRadius + arch.front;
  const rearArchR = v.rearTyreRadius + arch.rear;
  const archHeight = (x: number) => {
    let top = 0;
    if (Math.abs(x) < frontArchR) top = v.frontTyreRadius + Math.sqrt(frontArchR ** 2 - x * x);
    const dx = x - wb;
    if (Math.abs(dx) < rearArchR) top = v.rearTyreRadius + Math.sqrt(rearArchR ** 2 - dx * dx);
    return Math.max(0, top - bottom(x));
  };
  const wellF = v.frontTrack / 2 - v.frontTyreWidth / 2 - arch.well;
  const wellR = v.rearTrack / 2 - v.rearTyreWidth / 2 - arch.well;
  const wellInner = (x: number) => wellF + (wellR - wellF) * Math.min(1, Math.max(0, x / wb));

  return { x0, x1, halfWidth, bottom, shoulder, centre, archHeight, wellInner, topRise: t.curves.topRise ?? 3 };
}

type Tag = 'bottom' | 'well' | 'side' | 'top';
const S_SIDE = 5;
const S_ARC = 4;
const S_TOP = 9;

/** Half cross-section (y >= 0) at station x, from bottom centre round to top centre. */
function halfSection(p: BodyProfile, x: number): { y: number[]; z: number[]; tags: Tag[] } {
  const hw = p.halfWidth(x);
  const zb = p.bottom(x);
  const zf = Math.max(p.shoulder(x), zb + 60);
  const zc = Math.max(p.centre(x), zb + 60);
  const h = p.archHeight(x);
  const hwLow = hw - 25;
  const yw = Math.min(p.wellInner(x), hwLow - 5);
  const zs = Math.min(zb + h, zf - 25);
  const rad = Math.min(90, Math.max(20, zf - zs - 30));
  const zsh = zf - rad;

  const y: number[] = [0, yw * 0.5, yw, yw, hwLow];
  const z: number[] = [zb, zb, zb, zs, zs];
  const tags: Tag[] = ['bottom', 'bottom', 'well', 'well'];
  for (let s = 1; s <= S_SIDE; s++) {
    const t = s / S_SIDE;
    y.push(hwLow + (hw - hwLow) * Math.sin((Math.min(1, t * 1.6) * Math.PI) / 2));
    z.push(zs + (zsh - zs) * t);
    tags.push('side');
  }
  for (let a = 1; a <= S_ARC; a++) {
    const th = ((a / S_ARC) * Math.PI) / 2;
    y.push(hw - rad + rad * Math.cos(th));
    z.push(zsh + rad * Math.sin(th));
    tags.push('side');
  }
  const yTop = hw - rad;
  for (let u = 1; u <= S_TOP; u++) {
    const t = u / S_TOP;
    y.push(yTop * (1 - t));
    z.push(zc + (zf - zc) * (1 - smooth(t * p.topRise)));
    tags.push('top');
  }
  return { y, z, tags };
}

function stations(p: BodyProfile, v: Vehicle): number[] {
  const set = new Set<number>();
  for (let x = p.x0; x < p.x1; x += 25) set.add(Math.round(x));
  set.add(Math.round(p.x1));
  // Extra stations around the ends and the wheel arches keep their curves round.
  for (const k of [4, 10, 18]) {
    set.add(Math.round(p.x0 + k));
    set.add(Math.round(p.x1 - k));
  }
  const arch = arches(bodyTables(v));
  for (const [cx, rr] of [
    [0, v.frontTyreRadius + arch.front],
    [v.wheelbase, v.rearTyreRadius + arch.rear],
  ]) {
    for (const k of [1, 0.995, 0.98, 0.95, 0.9]) {
      set.add(Math.round(cx - rr * k));
      set.add(Math.round(cx + rr * k));
    }
  }
  return [...set].filter((x) => x >= p.x0 && x <= p.x1).sort((a, b) => a - b);
}

export interface BodyOpenings {
  /** left out for a closed car */
  cabin?: [number, number];
  hood: [number, number];
  rearLid: [number, number];
}

/** Where the openings start and end along the car, mm behind the front axle. */
export function bodyOpenings(v: Vehicle): BodyOpenings {
  const o = bodyTables(v).openings;
  const span = ([a, b]: [Station, Station]): [number, number] => [at(v, a), at(v, b)];
  return { ...(o.cabin ? { cabin: span(o.cabin) } : {}), hood: span(o.hood), rearLid: span(o.rearLid) };
}

export function buildBody(v: Vehicle): Record<PanelName, THREE.BufferGeometry> {
  const p = bodyProfile(v);
  const xs = stations(p, v);
  const open = bodyOpenings(v);
  const tb = bodyTables(v);
  const { cabinInset, hoodWidth, rearLidWidth, frontBumperTop, rearBumperTop } = tb.panels;
  const arch = arches(tb);
  const first = halfSection(p, xs[0]);
  const K = first.y.length;
  const R = 2 * K - 2;
  const pos: number[] = [];
  const secs = xs.map((x) => halfSection(p, x));

  secs.forEach((s, i) => {
    for (let rI = 0; rI < R; rI++) {
      const hI = rI < K ? rI : R - rI;
      const sign = rI < K ? 1 : -1;
      pos.push(xs[i] * MM, s.z[hI] * MM, sign * s.y[hI] * MM);
    }
  });

  const idx: Record<PanelName, number[]> = {
    shell: [],
    hood: [],
    rearLid: [],
    frontBumper: [],
    rearBumper: [],
    floor: [],
  };
  const frontArch = v.frontTyreRadius + arch.front;
  const rearArch = v.wheelbase + v.rearTyreRadius + arch.rear;

  for (let i = 0; i < xs.length - 1; i++) {
    const xm = (xs[i] + xs[i + 1]) / 2;
    const hw = p.halfWidth(xm);
    for (let rI = 0; rI < R; rI++) {
      const rN = (rI + 1) % R;
      const seg = rI < K - 1 ? rI : R - rI - 1;
      const tag = first.tags[seg];
      const s = secs[i];
      const ym = (s.y[seg] + s.y[seg + 1]) / 2;
      const zm = (s.z[seg] + s.z[seg + 1]) / 2;
      let panel: PanelName | null = 'shell';
      if (tag === 'top') {
        if (open.cabin && xm > open.cabin[0] && xm < open.cabin[1] && ym < hw - cabinInset) panel = null;
        else if (xm > open.hood[0] && xm < open.hood[1] && ym < hw * hoodWidth) panel = 'hood';
        else if (xm > open.rearLid[0] && xm < open.rearLid[1] && ym < hw * rearLidWidth) panel = 'rearLid';
        else if (xm < open.hood[0]) panel = 'frontBumper';
      } else if (tag === 'bottom') {
        panel = 'floor';
        if (xm < -frontArch) panel = 'frontBumper';
        if (xm > rearArch) panel = 'rearBumper';
      } else if (xm < -frontArch && zm < frontBumperTop) panel = 'frontBumper';
      else if (xm > rearArch && zm < rearBumperTop) panel = 'rearBumper';
      if (!panel) continue;
      const a = i * R + rI;
      const b = i * R + rN;
      const c = (i + 1) * R + rN;
      const d = (i + 1) * R + rI;
      idx[panel].push(a, c, b, a, d, c);
    }
  }

  // Flat caps close the nose and the tail.
  const cap = (i: number, panel: PanelName, flip: boolean) => {
    const s = secs[i];
    const zc = (s.z[0] + s.z[K - 1]) / 2;
    const centre = pos.length / 3;
    pos.push(xs[i] * MM, zc * MM, 0);
    for (let rI = 0; rI < R; rI++) {
      const a = i * R + rI;
      const b = i * R + ((rI + 1) % R);
      if (flip) idx[panel].push(centre, b, a);
      else idx[panel].push(centre, a, b);
    }
  };
  cap(0, 'frontBumper', false);
  cap(xs.length - 1, 'rearBumper', true);

  const position = new THREE.Float32BufferAttribute(pos, 3);
  const all = new THREE.BufferGeometry();
  all.setAttribute('position', position);
  all.setIndex(Object.values(idx).flat());
  all.computeVertexNormals();
  const normal = all.getAttribute('normal');

  const out = {} as Record<PanelName, THREE.BufferGeometry>;
  (Object.keys(idx) as PanelName[]).forEach((name) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', position);
    g.setAttribute('normal', normal);
    g.setIndex(idx[name]);
    g.computeBoundingSphere();
    out[name] = g;
  });
  all.dispose();
  return out;
}

export interface Greenhouse {
  windshield: THREE.BufferGeometry;
  frame: THREE.BufferGeometry;
}

/** Windshield with its frame, for a car whose tables have one (an open car); null otherwise. */
export function buildGreenhouse(v: Vehicle): Greenhouse | null {
  const ws = bodyTables(v).windshield;
  if (!ws) return null;
  const W = v.width / 2;
  const H = v.height;
  const baseX = at(v, ws.base);
  const headX = at(v, ws.head);
  const baseZ = ws.baseHeight;
  const headZ = H - ws.headDrop;
  const baseHW = W * ws.baseWidth;
  const headHW = W * ws.headWidth;

  // Windshield: a gently wrapped quad grid from cowl to header.
  const NU = 14;
  const NV = 6;
  const wp: number[] = [];
  const wi: number[] = [];
  const wsPoint = (u: number, t: number): [number, number, number] => {
    const hw = baseHW + (headHW - baseHW) * t;
    const x = baseX + (headX - baseX) * t + ws.sweep * (1 - ws.sweepTaper * t) * u * u;
    const z = baseZ + (headZ - baseZ) * t - ws.crown * u * u * t;
    return [x, hw * u, z];
  };
  for (let j = 0; j <= NV; j++) {
    for (let i = 0; i <= NU; i++) {
      const [x, y, z] = wsPoint((i / NU) * 2 - 1, j / NV);
      wp.push(x * MM, z * MM, y * MM);
    }
  }
  for (let j = 0; j < NV; j++) {
    for (let i = 0; i < NU; i++) {
      const a = j * (NU + 1) + i;
      const b = a + 1;
      const c = a + NU + 2;
      const d = a + NU + 1;
      wi.push(a, b, c, a, c, d);
    }
  }
  const windshield = new THREE.BufferGeometry();
  windshield.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
  windshield.setIndex(wi);
  windshield.computeVertexNormals();

  // Frame: A-pillars and header as one tube.
  const framePts: THREE.Vector3[] = [];
  const add = (u: number, t: number) => {
    const [x, y, z] = wsPoint(u, t);
    framePts.push(new THREE.Vector3(x * MM, z * MM, y * MM));
  };
  for (let j = 0; j <= NV; j++) add(1, j / NV);
  for (let i = NU - 1; i >= 0; i--) add((i / NU) * 2 - 1, 1);
  for (let j = NV - 1; j >= 0; j--) add(-1, j / NV);
  const frame = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(framePts, false, 'centripetal'), 80, ws.frame, 6);

  return { windshield, frame };
}
