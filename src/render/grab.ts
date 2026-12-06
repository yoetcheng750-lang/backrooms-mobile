export const GRAB_DURATION = 1.62;

function ease(start: number, end: number, time: number) {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

/** Reach first, then jolt the camera after the grasp connects. */
export function grabPose(time: number, reducedMotion: boolean) {
  const reach = ease(0, 0.38, time);
  const pull = ease(0.34, 0.88, time);
  const shake = reducedMotion ? 0 : ease(0.29, 0.59, time) * (1 - 0.78 * ease(0.85, 1.58, time));
  return { reach, pull, shake, turn: ease(0, 0.37, time) };
}
