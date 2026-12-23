// Who this build of the app is for. Everything here comes from the car folder
// (CAR_DIR in config.json, e.g. cars/997) and is fixed when the app is built or
// the dev server starts (vite.config.ts), so it is there before any data loads:
//
//   car.json     names, the few words that differ from car to car, the views
//   shapes.json  optional: shapes only this car has (door, lights, spoiler ...)
//   body.json    optional: the drawn body of this car
//
// A car folder may leave out every optional piece: the app then draws plain
// generic shapes and a plain body, and derives its views from the car's
// dimensions. Everything else about the car arrives at run time in the
// generated data.
import type { PanelName, PresetId, Vec3 } from './types';

/**
 * A place along the car: 'f' ahead of the front axle (k x the front overhang),
 * 'c' between the axles (k x the wheelbase, 0 at the front axle), 'r' behind
 * the rear axle (k x the rear overhang).
 */
export type Station = ['f' | 'c' | 'r', number];
/** A key point of a curve along the car: [where, k, value]. */
export type Key = ['f' | 'c' | 'r', number, number];

/** One camera view. Anything left out keeps the default for that view (src/views.ts). */
export interface ViewDef {
  /** camera-controls angles: azimuth 0 looks at the car's left side, pi/2 from behind */
  azimuth?: number;
  polar?: number;
  /** area framed at car level (car mm); null for the whole car */
  region?: { center: Vec3; radius: number } | null;
  /** panels of the drawn body lifted off in this view */
  hide?: PanelName[];
}

export interface DoorShape {
  /** how far the skin sits inside its widest point by height: [v, mm], v = -1 bottom .. +1 beltline */
  tuck?: [number, number][];
  /** outline corner radii seen from the side, mm */
  corners?: { frontTop: number; rearTop: number; rearBottom: number; frontBottom: number };
  /** how far the rear edge comes forward toward the bottom, as a fraction of the door's height */
  rearSlant?: number;
  /** top front corner cut back, as a fraction of the door's length */
  topFrontCut?: number;
  /** front-to-back crown, mm */
  crown?: number;
}

export interface CarShapes {
  door?: DoorShape;
  headlight?: {
    /** half-width of the lens along its length: [u, fraction of the box's half-width] */
    outline?: [number, number][];
    /** how much lower the outer edge sits, as a slope */
    bank?: number;
  };
  taillight?: {
    /** [across, bottom, top] normalised to the box, inner end first */
    band: [number, number, number][];
    /** surface x (normalised) at each band row, at evenly spaced heights bottom to top */
    surface: number[][];
  };
  spoiler?: { style?: 'aerofoil' | 'lid-panel' };
  accessoryBelt?: {
    /** pulleys the belt runs round: [across, up, radius] normalised to the belt-drive box */
    pulleys: [number, number, number][];
  };
  tensioner?: {
    /** tensioners below this height (mm) have their head at the bottom */
    headDownBelow?: number;
  };
}

/** The drawn body: a loft through these curves, split into panels. See scene/bodyGeometry.ts. */
export interface BodyTables {
  curves: {
    /** values are fractions of half the car's width */
    halfWidth: Key[];
    /** heights, mm */
    bottom: Key[];
    shoulder: Key[];
    centre: Key[];
    /** how quickly the top rises from the shoulder to the centre line: 1 a gentle crown, 3 a roof with upright sides */
    topRise?: number;
  };
  /** where the openings start and end; cabin left out for a closed car */
  openings: { cabin?: [Station, Station]; hood: [Station, Station]; rearLid: [Station, Station] };
  /** how far the wheel arches stand off the tyres, and the wheel wells off the tyres' inner faces, mm */
  arches?: { front?: number; rear?: number; well?: number };
  panels: {
    /** how far in from the body side the cabin opening starts, mm */
    cabinInset: number;
    /** the lids' width as a fraction of the body's */
    hoodWidth: number;
    rearLidWidth: number;
    /** the height up to which the ends count as bumper, mm */
    frontBumperTop: number;
    rearBumperTop: number;
  };
  /** left out: no windshield is drawn */
  windshield?: {
    base: Station;
    head: Station;
    /** cowl height, mm */
    baseHeight: number;
    /** how far the header sits below the car's overall height, mm */
    headDrop: number;
    /** half-widths as fractions of half the car's width */
    baseWidth: number;
    headWidth: number;
    /** how far the sides wrap back, mm, and how much less at the top */
    sweep: number;
    sweepTaper: number;
    /** how much the sides of the header drop, mm */
    crown: number;
    /** radius of the frame tube, m */
    frame: number;
  };
}

export interface CarIdentity {
  schema: number;
  /** folder name of the car, e.g. "997" */
  id: string;
  app: {
    /** shown as the page title and on the start-up error screen */
    name: string;
    /** home-screen name on a phone */
    shortName: string;
    /** one line for the web app manifest */
    description: string;
  };
  /** the maker, as in "Porsche door label" */
  make: string;
  /** the model generation the known weak points are about, e.g. "997.1" */
  platform: string;
  /** the engine family, e.g. "M97" */
  engine: string;
  /** which side the driver sits on; left out, the sides are just LEFT and RIGHT */
  driverSide?: 'left' | 'right';
  /** changes to the default views, by view id */
  views?: Partial<Record<PresetId, ViewDef>>;
  /** from shapes.json */
  shapes?: CarShapes;
  /** from body.json */
  body?: BodyTables;
}

declare const __CAR__: CarIdentity;

export const CAR: CarIdentity = __CAR__;
