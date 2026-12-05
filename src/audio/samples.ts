/**
 * 采样音效层：真实录音（恐怖音效库 vol.1），补足 WebAudio 合成的不足。
 *
 * - 脚步：Carpet Footstep ×4，随机不重复，音量随移动档位
 * - 实体低吼：Monster Growl ×4，随距离与状态触发
 * - 门：Creaking Door ×2
 * - 环境风：Ambient Wind ×2，循环播放
 *
 * 浏览器要求用户手势后才能播放，首次点击时统一解锁。
 */

export type StepSample = 1 | 2 | 3 | 4;

const STEP_SOURCES = [
  'audio/step/carpet-1.ogg',
  'audio/step/carpet-2.ogg',
  'audio/step/carpet-3.ogg',
  'audio/step/carpet-4.ogg',
];

const GROWL_SOURCES = [
  'audio/entity/growl-1.ogg',
  'audio/entity/growl-2.ogg',
  'audio/entity/growl-3.ogg',
  'audio/entity/growl-4.ogg',
];

const DOOR_SOURCES = ['audio/world/door-1.ogg', 'audio/world/door-2.ogg'];
const WIND_SOURCES = ['audio/world/wind-1.ogg', 'audio/world/wind-2.ogg'];

interface Pool {
  clips: HTMLAudioElement[];
  next: number;
  base: number;
}

function makePool(sources: readonly string[], volume: number, loop = false): Pool {
  const clips = sources.map((src) => {
    const audio = new Audio(src);
    audio.preload = 'auto';
    audio.volume = volume;
    audio.loop = loop;
    return audio;
  });
  return { clips, next: 0, base: volume };
}

export interface Ambient {
  playSample(name: SampleName, volume?: number): void;
  /** 循环的环境风，返回是否成功启动 */
  startWind(): void;
  stopWind(): void;
  setVolume(volume: number): void;
  /** 实体跑到某处时的低吼，intensity 0..1 */
  growl(intensity: number): void;
  door(): void;
  step(loudness: number): void;
  dispose(): void;
}

export type SampleName = 'step' | 'growl' | 'door' | 'wind';

const BASE_VOLUME = {
  step: 0.55,
  growl: 0.85,
  door: 0.7,
  wind: 0.22,
};

export function createAmbient(initialVolume = 1): Ambient {
  let master = Math.max(0, Math.min(1, initialVolume));
  let unlocked = false;

  const pools = {
    step: makePool(STEP_SOURCES, BASE_VOLUME.step),
    growl: makePool(GROWL_SOURCES, BASE_VOLUME.growl),
    door: makePool(DOOR_SOURCES, BASE_VOLUME.door),
    wind: makePool(WIND_SOURCES, BASE_VOLUME.wind, true),
  };

  const applyVolume = (): void => {
    for (const [key, pool] of Object.entries(pools) as Array<[SampleName, Pool]>) {
      const base = BASE_VOLUME[key] * master;
      for (const clip of pool.clips) clip.volume = Math.min(1, base);
    }
  };

  const unlock = (): void => {
    unlocked = true;
    window.removeEventListener('pointerdown', unlock, true);
    applyVolume();
  };
  window.addEventListener('pointerdown', unlock, true);

  const play = (pool: Pool, gain = 1): void => {
    if (!unlocked || pool.clips.length === 0) return;
    const clip = pool.clips[pool.next % pool.clips.length]!;
    pool.next += 1;

    // 每次播放前重设音量，避免被上一条的临时调整影响
    clip.volume = Math.max(0, Math.min(1, pool.base * master * gain));

    try {
      clip.currentTime = 0;
    } catch {
      /* 还没加载好 */
    }
    void clip.play().catch(() => {});
  };

  applyVolume();

  let wind: HTMLAudioElement | null = null;

  return {
    playSample(name: SampleName, gain = 1) {
      play(pools[name], gain);
    },
    startWind() {
      if (!unlocked || wind) return;
      const clip = pools.wind.clips[Math.floor(Math.random() * pools.wind.clips.length)]!;
      wind = clip;
      clip.volume = BASE_VOLUME.wind * master;
      void clip.play().catch(() => {
        if (wind === clip) wind = null;
      });
    },
    stopWind() {
      for (const clip of pools.wind.clips) {
        clip.pause();
        clip.currentTime = 0;
      }
      wind = null;
    },
    setVolume(volume: number) {
      master = Math.max(0, Math.min(1, volume));
      applyVolume();
    },
    growl(intensity: number) {
      const gain = Math.max(0, Math.min(1, intensity));
      play(pools.growl, gain);
    },
    door() {
      play(pools.door);
    },
    step(loudness: number) {
      const gain = Math.max(0.18, Math.min(1, loudness));
      play(pools.step, gain);
    },
    dispose() {
      window.removeEventListener('pointerdown', unlock, true);
      wind = null;
      for (const pool of Object.values(pools)) {
        for (const clip of pool.clips) {
          clip.pause();
          clip.src = '';
        }
      }
    },
  };
}
