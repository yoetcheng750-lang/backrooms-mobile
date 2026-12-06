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
  // 之前写成 `drain > 0 ? drain : 1`：传 0 会被当成非法值回退成 1，
  // 也就是「关掉理智消耗」反而变成满速掉。现在 0 是合法的「不掉」。
  const rate = Number.isFinite(drain) ? Math.max(0, drain) : 1;
  // value 必须保持有限：一旦变成 NaN，下游 sanity === 0 的判死永远为假，
  // 理智归零这条死法会静默失效。
  const base = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
  return Math.max(0, base - (Math.max(0, Number.isFinite(dt) ? dt : 0) * rate) / SANITY_FULL_DRAIN_SECONDS);
}

export function restoreSanity(value: number): number {
  return Math.min(1, value + 0.5);
}
