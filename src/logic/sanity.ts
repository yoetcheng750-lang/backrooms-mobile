export const SANITY_COUNTDOWN = 10;

export function loadSanity(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}

export function stepSanity(value: number, dt: number): number {
  return Math.max(0, value - Math.max(0, dt) / 3000);
}

export function restoreSanity(value: number): number {
  return Math.min(1, value + 0.5);
}
