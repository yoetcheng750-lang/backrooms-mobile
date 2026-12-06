export type LoadingMode = 'normal' | 'forced';
// 4 秒 / 10 秒：6 秒对 YOET 来说偏久，这是他自己定的时长。
export function loadingMinimum(mode: LoadingMode): number { return mode === 'forced' ? 10_000 : 4_000; }
export function loadingPresentation(mode: LoadingMode, elapsed: number, ready: boolean) {
  const fraction = Math.max(0, Math.min(1, elapsed / loadingMinimum(mode)));
  return { done: ready && fraction >= 1, progress: ready ? .85 + .15 * fraction : .8 * fraction };
}
