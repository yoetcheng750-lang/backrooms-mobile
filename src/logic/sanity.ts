/** A saved zero is intentional. Older or invalid snapshots start with a full meter. */
export function loadSanity(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}

export function stepSanity(value: number, dt: number, lit: boolean, pursuing: boolean): number {
  if (value <= 0) return 0;
  const rate = (lit ? 0.007 : -0.012) - (pursuing ? 0.035 : 0);
  return Math.min(1, Math.max(0, value + rate * dt));
}

export function restoreSanity(value: number): number {
  return Math.min(1, value + 0.45);
}
