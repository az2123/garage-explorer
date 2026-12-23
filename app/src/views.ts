// The camera views of the car, by id. The ids are fixed because the car's maps
// name them ("preset": "under"); what each one looks at and which panels of the
// drawn body it lifts off come from defaults worked out from the car's
// dimensions, changed by "views" in the car's car.json where the car differs
// (a rear engine bay, a front luggage compartment).
import { CAR } from './carIdentity';
import type { PanelName, PresetId, Vec3, Vehicle } from './types';

export interface View {
  /** camera-controls angles: azimuth 0 looks at the car's left side, pi/2 from behind */
  azimuth: number;
  polar: number;
  /** area framed at car level (car mm); the whole car when omitted */
  region?: { center: Vec3; radius: number };
  /** panels of the drawn body lifted off */
  hide: PanelName[];
}

const HALF = Math.PI / 2;

export const PRESET_ORDER: PresetId[] = ['iso', 'top', 'under', 'left', 'right', 'rear', 'frunk'];

/** Views for a car that says nothing: the whole car from each side, and the two ends with their lid or bumper off. */
function defaultViews(v: Vehicle): Record<PresetId, View> {
  const end = v.width * 0.58;
  return {
    iso: { azimuth: -0.62, polar: 1.12, hide: [] },
    top: { azimuth: HALF, polar: 0.02, hide: [] },
    under: { azimuth: -HALF, polar: Math.PI - 0.02, hide: ['floor'] },
    left: { azimuth: 0, polar: HALF, hide: [] },
    right: { azimuth: Math.PI, polar: HALF, hide: [] },
    rear: {
      azimuth: HALF,
      polar: 1.32,
      region: { center: [v.wheelbase + v.rearOverhang * 0.75, 0, v.height * 0.37], radius: end },
      hide: ['rearBumper'],
    },
    // the front compartment, whatever is in it
    frunk: {
      azimuth: -HALF,
      polar: 0.5,
      region: { center: [-v.frontOverhang * 0.36, 0, v.height * 0.46], radius: end },
      hide: ['hood'],
    },
  };
}

const cache = new WeakMap<Vehicle, Record<PresetId, View>>();

/** The car's views: the defaults with the car's own changes on top. */
export function carViews(v: Vehicle): Record<PresetId, View> {
  let views = cache.get(v);
  if (views) return views;
  views = defaultViews(v);
  for (const id of PRESET_ORDER) {
    const own = CAR.views?.[id];
    if (!own) continue;
    const { region, ...rest } = own;
    views[id] = { ...views[id], ...rest };
    if (region === null) delete views[id].region;
    else if (region) views[id].region = region;
  }
  cache.set(v, views);
  return views;
}
