// The tab canvas and the dock indicator share one position, `progress`, measured
// in tabs (0 = first tab, 1.5 = halfway between the second and third). A spring
// moves it toward the active tab; while the indicator is dragged it follows the
// finger, so the whole canvas slides with it. Subscribers get every frame
// without React re-rendering.

type Listener = (p: number, velocity: number) => void;

let progress = 0;
let target = 0;
let velocity = 0;
let dragging = false;
let raf = 0;
const listeners = new Set<Listener>();

// Close to critically damped: settles in ~250 ms and overshoots by under 0.2%,
// so a jump across several tabs never shows past the last one.
const STIFFNESS = 0.3;
const DAMPING = 0.45;

function emit() {
  listeners.forEach((l) => l(progress, velocity));
}

function step() {
  if (dragging) {
    raf = 0;
    return;
  }
  velocity = (velocity + (target - progress) * STIFFNESS) * DAMPING;
  progress += velocity;
  if (Math.abs(target - progress) < 0.0005 && Math.abs(velocity) < 0.0005) {
    progress = target;
    velocity = 0;
    emit();
    raf = 0;
    return;
  }
  emit();
  raf = requestAnimationFrame(step);
}

function run() {
  if (!raf) raf = requestAnimationFrame(step);
}

export const motion = {
  get: () => progress,
  subscribe(l: Listener): () => void {
    listeners.add(l);
    l(progress, velocity);
    return () => {
      listeners.delete(l);
    };
  },
  /** Animate to a tab. `instant` jumps (first paint, reduced motion). */
  goTo(index: number, instant = false) {
    target = index;
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      progress = index;
      velocity = 0;
      emit();
      return;
    }
    run();
  },
  drag(p: number, v: number) {
    dragging = true;
    progress = p;
    velocity = v;
    emit();
  },
  release(index: number) {
    dragging = false;
    target = index;
    run();
  },
};
