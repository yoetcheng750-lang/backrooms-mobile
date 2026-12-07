/**
 * UI 音效：Kenney UI Audio（CC0 1.0），已转成 Opus。
 * 来源与许可见 CREDITS.md。
 */
export type SfxName = 'click' | 'hover' | 'toggle';

const SOURCES: Record<SfxName, string> = {
  click: 'sfx/click1.ogg',
  hover: 'sfx/rollover2.ogg',
  toggle: 'sfx/switch13.ogg',
};

const VOLUME: Record<SfxName, number> = {
  click: 0.95,
  hover: 0.55,
  toggle: 0.85,
};

/** 每个音效保留几个实例轮换，避免连续点击时被截断 */
const POOL_SIZE = 3;

export interface Sfx {
  play(name: SfxName): void;
  setVolume(volume: number): void;
  dispose(): void;
}

export function createSfx(masterVolume = 1): Sfx {
  const pools = new Map<SfxName, HTMLAudioElement[]>();
  const cursor = new Map<SfxName, number>();
  let volume = masterVolume;
  let unlocked = false;

  for (const [name, src] of Object.entries(SOURCES) as Array<[SfxName, string]>) {
    const list: HTMLAudioElement[] = [];
    for (let i = 0; i < POOL_SIZE; i += 1) {
      const audio = new Audio(src);
      audio.preload = 'auto';
      audio.volume = VOLUME[name] * volume;
      list.push(audio);
    }
    pools.set(name, list);
    cursor.set(name, 0);
  }

  // 首次点击时解锁（浏览器策略）
  const unlock = (): void => {
    unlocked = true;
    window.removeEventListener('pointerdown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, true);

  return {
    play(name: SfxName) {
      if (!unlocked) return;
      const list = pools.get(name);
      if (!list) return;
      const index = cursor.get(name) ?? 0;
      const audio = list[index % list.length]!;
      cursor.set(name, index + 1);
      audio.currentTime = 0;
      audio.volume = VOLUME[name] * volume;
      void audio.play().catch(() => {});
    },
    setVolume(next: number) {
      volume = Math.max(0, Math.min(1, next));
      for (const [name, list] of pools) {
        for (const audio of list) audio.volume = VOLUME[name] * volume;
      }
    },
    dispose() {
      window.removeEventListener('pointerdown', unlock, true);
      unlocked = false;
      for (const list of pools.values()) {
        for (const audio of list) {
          audio.pause();
          audio.src = '';
        }
      }
      pools.clear();
    },
  };
}
