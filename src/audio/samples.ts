/**
 * 采样音效层：真实录音（恐怖音效库 vol.1），补足 WebAudio 合成的不足。
 *
 * - 门：Creaking Door ×2
 * - 环境风：Ambient Wind ×2，循环播放
 *
 * 浏览器要求用户手势后才能播放，首次点击时统一解锁。
 */

import type { MazeStyle } from '../logic/maze';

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
  /** 尝试启动循环环境风 */
  startWind(style?: MazeStyle): void;
  stopWind(): void;
  setVolume(volume: number): void;
  setDucked(ducked: boolean): void;
  door(): void;
  dispose(): void;
}

export type SampleName = 'door' | 'wind';

const BASE_VOLUME = {
  door: 0.7,
  wind: 0.22,
};

export function createAmbient(initialVolume = 1): Ambient {
  let master = Math.max(0, Math.min(1, initialVolume));
  let mix = 1;
  let unlocked = false;
  let wind: HTMLAudioElement | null = null;
  let room: HTMLAudioElement | undefined;
  let roomStyle: MazeStyle | undefined;
  let playbackAttempt = 0;

  const pools = {
    door: makePool(DOOR_SOURCES, BASE_VOLUME.door),
    wind: makePool(WIND_SOURCES, BASE_VOLUME.wind, true),
  };

  const applyVolume = (): void => {
    for (const [key, pool] of Object.entries(pools) as Array<[SampleName, Pool]>) {
      const base = BASE_VOLUME[key] * master * mix;
      for (const clip of pool.clips) clip.volume = Math.min(1, base);
    }
    if (room) room.volume = 0.31 * master * mix;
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
    clip.volume = Math.max(0, Math.min(1, pool.base * master * mix * gain));

    try {
      clip.currentTime = 0;
    } catch {
      /* 还没加载好 */
    }
    void clip.play().catch(() => {});
  };

  applyVolume();

  function startWind(style?: MazeStyle): void {
    if (!unlocked || wind) return;
    if (style && (roomStyle !== style || !room)) {
      if (room) room.src = '';
      room = new Audio(`${import.meta.env.BASE_URL}audio/ambience/${style}.flac`);
      roomStyle = style;
      room.loop = true;
    }
    const clip = style && room ? room : pools.wind.clips[Math.floor(Math.random() * pools.wind.clips.length)]!;
    const attempt = ++playbackAttempt;
    wind = clip;
    applyVolume();
    void clip.play().catch(() => {
      if (attempt !== playbackAttempt) return;
      wind = null;
      if (style) startWind();
    });
  }

  return {
    playSample(name: SampleName, gain = 1) {
      play(pools[name], gain);
    },
    startWind,
    stopWind() {
      playbackAttempt += 1;
      room?.pause();
      for (const clip of pools.wind.clips) {
        clip.pause();
        try { clip.currentTime = 0; } catch { /* metadata unavailable */ }
      }
      wind = null;
    },
    setVolume(volume: number) {
      const next = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : master;
      if (master === next) return;
      master = next;
      applyVolume();
    },
    setDucked(ducked: boolean) {
      const next = ducked ? 0.16 : 1;
      if (mix === next) return;
      mix = next;
      applyVolume();
    },
    door() {
      play(pools.door);
    },
    dispose() {
      playbackAttempt += 1;
      window.removeEventListener('pointerdown', unlock, true);
      wind = null;
      if (room) {
        room.pause();
        room.src = '';
        room = undefined;
      }
      for (const pool of Object.values(pools)) {
        for (const clip of pool.clips) {
          clip.pause();
          clip.src = '';
        }
      }
    },
  };
}
