/**
 * Car coordinates, millimetres:
 *   x = rearward from the front-axle centre line (front bumper is negative)
 *   y = toward the car's LEFT side as seen from the driver's seat (driver side on this US car)
 *   z = up from the ground
 */
export type Vec3 = [number, number, number];

/** Where a statement comes from. "general" is shown as "general knowledge — verify". */
export interface Source {
  kind: 'manual' | 'general';
  pages?: number[];
  note?: string;
}

export interface Shape {
  id: string;
  label: string;
  type: 'box' | 'cyl' | 'tube' | 'wheel';
  /** box, cyl, wheel */
  center?: Vec3;
  /** box: extent along car x, y, z */
  size?: Vec3;
  /** box: draw a shaped stand-in inside the box instead of a plain block (scene/forms.ts) */
  form?:
    | 'door'
    | 'seat'
    | 'rear-seat'
    | 'backrest'
    | 'steering-wheel'
    | 'dashboard'
    | 'cluster'
    | 'boxer-bank'
    | 'tailpipes'
    | 'headlight'
    | 'taillight'
    | 'control-arm'
    | 'strut'
    | MechForm;
  /** cyl, wheel: axis of the cylinder in car axes */
  axis?: 'x' | 'y' | 'z';
  radius?: number;
  length?: number;
  /** tube: centre-line points */
  path?: Vec3[];
  /** degrees about the viewer axes (rearward, up, left) */
  rot?: Vec3;
  color?: string;
  /** plain-English location */
  where?: string;
  source: Source;
  /** set when the part on this car is not the factory part */
  aftermarket?: string;
  /** computed by build_hierarchy.py */
  bbox?: BBox;
}

export interface BBox {
  min: Vec3;
  max: Vec3;
}

export interface ManualRoot {
  id: string;
  section: 'repair' | 'parts';
  path: string[];
  page?: number;
  url?: string;
  pages: number;
  torques: number;
  images: number;
  notFitted?: string;
}

export interface PageRef {
  page: number;
  url: string;
  kind: 'content' | 'parts' | 'labor' | 'diagram' | 'stub';
  section: 'repair' | 'parts';
  /** first-level group, e.g. "Service and Repair" */
  group: string;
  /** full group path, e.g. "Service and Repair › Removal and Replacement › Removing" */
  label: string;
  title?: string;
  images?: string[];
  torques?: number;
  /** identical copies of this page filed elsewhere in the manual */
  alsoAt?: number[];
}

export interface Torque {
  text: string;
  nm?: number[];
  ftlb?: number[];
  heading?: string;
  context?: string;
  page: number;
}

export interface PartNumberRow {
  name?: string;
  group?: string[];
  manufacturer?: string;
  oem?: string;
  pn?: string;
  price?: number;
  notes?: string;
  noPartNumber?: boolean;
  nameInferred?: boolean;
  /** set when the row is for a variant this car is not, e.g. ceramic brakes */
  notThisCar?: string;
  page: number;
}

export interface LaborRow {
  operation?: string;
  group?: string[];
  item?: string;
  standardHours?: number;
  warrantyHours?: number;
  skillLevel?: string;
  notThisCar?: string;
  page: number;
}

export interface Mention {
  page: number;
  url: string;
  label: string;
  count: number;
  snippet: string;
  /** the excerpt is a work step that names the part */
  step: boolean;
  /** ...and that step removes it */
  removal: boolean;
}

export interface NodeStats {
  pages: number;
  torques: number;
  images: number;
  partNumbers?: number;
  labor?: number;
  partsPages?: number;
  laborPages?: number;
}

/** One node of the hierarchy: the car, a system, an assembly or a part. */
export interface HNode {
  id: string;
  name: string;
  level: number;
  kind: 'car' | 'system' | 'assembly' | 'part' | 'reference';
  parent: string | null;
  children: string[];
  summary: string;
  location?: { text: string; source: Source } | null;
  note?: string;
  /** reason this equipment is not on the car; it is kept only so it can be searched */
  notFitted?: string;
  shapes: Shape[];
  bbox: BBox | null;
  center: Vec3 | null;
  stats: NodeStats;
  /** systems */
  color?: string;
  explode?: Vec3;
  explodeLateral?: number;
  manualRoots?: ManualRoot[];
  /** parts */
  sources?: { section: string; path: string[] }[];
  pages?: PageRef[];
  description?: { text: string; page: number } | null;
  torques?: Torque[];
  relatedTorques?: Torque[];
  partNumbers?: PartNumberRow[];
  textPartNumbers?: { pn: string; text: string; page: number }[];
  labor?: LaborRow[];
  tools?: { tool: string; text: string; page: number }[];
  capacities?: { text: string; page: number }[];
  dtcs?: string[];
  mentions?: Mention[];
}

/** A system node always has these. Its bbox and center are null while nothing is drawn for it yet. */
export type SystemNode = HNode & { color: string; explode: Vec3; explodeLateral: number };

export interface Vehicle {
  name: string;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  frontOverhang: number;
  rearOverhang: number;
  frontTrack: number;
  rearTrack: number;
  frontTyreRadius: number;
  rearTyreRadius: number;
  frontTyreWidth: number;
  rearTyreWidth: number;
  sources: Record<string, Source>;
  bodyModel?: BodyModel | null;
}

/**
 * A real body shell in place of the procedural one (scene/CarBody.tsx).
 * Car axes for offsets: x rearward, y left, z up, millimetres.
 */
export interface BodyModel {
  url: string;
  /** short name shown on the toggle and in the credit line */
  label?: string;
  /** attribution the model's licence asks for */
  credit?: string;
  /** turn about the vertical axis so the nose points to the front (-x) */
  yawDeg?: number;
  /** "wheels": scale so the model's wheel centres sit on our axles; "length" (default): scale to the car's length */
  fit?: 'wheels' | 'length';
  /** materials whose meshes are the model's tyres; used by fit "wheels" */
  wheelMaterials?: string[];
  /** materials whose meshes are not drawn (its own wheels, so ours stay clickable) */
  hideMaterials?: string[];
  /** repaint one material, e.g. the body paint; `solidColor` is used while the body is solid */
  paint?: { material: string; color: string; solidColor?: string };
  /** nudge after fitting, millimetres in car axes */
  offset?: Vec3;
}

export interface Hierarchy {
  schema: number;
  vehicle: Vehicle;
  /** Where the manual's pages are served, or null when the data was built without a manual. */
  manualUrlPrefix: string | null;
  root: string;
  systems: string[];
  nodes: Record<string, HNode>;
  crossReference: { name: string; section: string; pages: number; page?: number; url?: string }[];
  notFitted: { name: string; section: string; path: string[]; reason: string; page?: number; url?: string }[];
  unmapped: { section: string; path: string[] }[];
  overviewPages: { page: number; url: string; title: string }[];
  /** id of the node holding non-physical reference material */
  reference: string | null;
  /** fault code -> its chart page and the part that page belongs to */
  dtcs: Record<string, { page: number; url: string; part: string | null }>;
}

export type PresetId = 'iso' | 'top' | 'under' | 'left' | 'right' | 'rear' | 'frunk';
export type BodyMode = 'ghost' | 'solid' | 'hidden';
export type PanelName = 'shell' | 'hood' | 'rearLid' | 'frontBumper' | 'rearBumper' | 'floor';

/** General part shapes drawn by scene/mech.ts. */
export type MechForm =
  | 'accessory-belt'
  | 'airbox'
  | 'battery'
  | 'brake-booster'
  | 'brake-disc'
  | 'caliper'
  | 'canister'
  | 'catalyst'
  | 'clutch'
  | 'coil-row'
  | 'control-panel'
  | 'cover-plate'
  | 'crankcase'
  | 'damper-pulley'
  | 'dash-clock'
  | 'drive-shaft'
  | 'electric-pump'
  | 'engine-carrier'
  | 'filter-panel'
  | 'final-drive'
  | 'folded-top'
  | 'fuel-rail'
  | 'fuel-tank'
  | 'fuse-board'
  | 'gear-lever'
  | 'gearbox'
  | 'handbrake'
  | 'heat-exchanger'
  | 'hub'
  | 'hvac-box'
  | 'hydraulic-cylinder'
  | 'hydraulic-unit'
  | 'intake-manifold'
  | 'module'
  | 'muffler'
  | 'oil-pan'
  | 'pedal-box'
  | 'pulley-unit'
  | 'rack'
  | 'ram'
  | 'relay-board'
  | 'reservoir'
  | 'roll-hoop'
  | 'sensor'
  | 'shaft-seal'
  | 'spacer'
  | 'spoiler'
  | 'starter'
  | 'subframe'
  | 'tank-pump'
  | 'tensioner'
  | 'throttle-body'
  | 'timing-chain'
  | 'top-latch'
  | 'wiper-linkage'
  | 'window-regulator'
  | 'door-trim'
  | 'centre-console'
  | 'floor-mat'
  | 'sun-visor'
  | 'glovebox'
  | 'scuff-plate';
