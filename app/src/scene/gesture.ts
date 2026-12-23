// Touch gestures vs taps. During a two-finger pinch or pan one finger can stay
// almost still over a part, and lifting it reads as a click on that part.
//
// On a computer the same thing happens with a trackpad: two-finger scroll or
// pinch arrives as wheel events, and a light touch as the fingers land can
// register as a tap-to-click.
//
// Guards, any one of which rejects the click:
// - once a second pointer (or touch) lands, the gesture is multi-touch until
//   every finger is up and a new touch starts;
// - a touch counts as a tap only if the finger was down briefly (a finger
//   resting through a pan or pinch is down far longer);
// - a click near a wheel gesture (within WHEEL_MS before it, or a wheel or a
//   second finger within SETTLE_MS after it) is part of that gesture; clicks
//   are acted on after SETTLE_MS for that reason (see onTap);
// - touch never hovers (there is no hover on a touch screen; a hover
//   highlight left behind by a gesture looks like a selection).
const down = new Map<number, number>(); // pointerId -> time it went down
let multi = false;
let lastType = 'mouse';
let lastPressMs = 0;
let lastWheel = -Infinity;
let lastMulti = -Infinity;
const TAP_MS = 450;
const WHEEL_MS = 350;
const SETTLE_MS = 200;

function onDown(e: PointerEvent) {
  if (down.size === 0) multi = false;
  down.set(e.pointerId, performance.now());
  lastType = e.pointerType;
  if (down.size > 1) {
    multi = true;
    lastMulti = performance.now();
  }
}

function onUp(e: PointerEvent) {
  const t = down.get(e.pointerId);
  lastType = e.pointerType;
  lastPressMs = t === undefined ? Infinity : performance.now() - t;
  down.delete(e.pointerId);
}

function onTouch(e: TouchEvent) {
  if (e.touches.length > 1) {
    multi = true;
    lastMulti = performance.now();
  }
}

function onWheel() {
  lastWheel = performance.now();
}

if (typeof window !== 'undefined') {
  // capture phase on window: runs before the canvas sees the event
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);
  window.addEventListener('touchstart', onTouch, { capture: true, passive: true });
  window.addEventListener('touchmove', onTouch, { capture: true, passive: true });
  window.addEventListener('wheel', onWheel, { capture: true, passive: true });
  // a release that never reached the page must not leave taps blocked
  window.addEventListener('blur', () => down.clear());
}

/** True while (and right after) a gesture that used two or more fingers. */
export const multiTouch = () => multi;

/** Whether the click that just happened is a deliberate tap or mouse click, not the end of a gesture. */
export const isTap = () =>
  !multi && (lastType !== 'touch' || lastPressMs < TAP_MS) && performance.now() - lastWheel > WHEEL_MS;

/**
 * Run `act` for a click if it is a tap and no scroll, pinch or second finger
 * follows within SETTLE_MS (by then the click is known to be on its own).
 */
export function onTap(act: () => void) {
  if (!isTap()) return;
  const at = performance.now();
  window.setTimeout(() => {
    if (lastWheel >= at || lastMulti >= at || multi) return;
    act();
  }, SETTLE_MS);
}
