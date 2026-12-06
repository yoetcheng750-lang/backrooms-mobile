export const SANITY_COUNTDOWN = 10;

export function loadSanity(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}

/** 满理智到 0 需要的秒数（标准难度） */
export const SANITY_FULL_DRAIN_SECONDS = 3000;

/**
 * @param drain 消耗倍率：难度档位用，1 = 标准
 */
export function stepSanity(value: number, dt: number, drain = 1): number {
  const rate = Number.isFinite(drain) && drain > 0 ? drain : 1;
  return Math.max(0, value - (Math.max(0, dt) * rate) / SANITY_FULL_DRAIN_SECONDS);
}

export function restoreSanity(value: number): number {
  return Math.min(1, value + 0.5);
}
