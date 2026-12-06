export type LoadingMode = 'normal' | 'forced';
// YOET 明确要求：进游戏前必须停留 6 秒，不能秒进。这里同步成 6 秒 / 10 秒。
export function loadingMinimum(mode: LoadingMode): number { return mode === 'forced' ? 10_000 : 6_000; }
export function loadingPresentation(mode: LoadingMode, elapsed: number, ready: boolean) {
  const fraction = Math.max(0, Math.min(1, elapsed / loadingMinimum(mode)));
  return { done: ready && fraction >= 1, progress: ready ? .85 + .15 * fraction : .8 * fraction };
}
