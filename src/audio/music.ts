/**
 * 主菜单音乐：一个 <audio> 元素 + 淡入淡出。
 * 浏览器要求用户手势后才能出声，所以 play() 失败时会挂一次性的点击监听重试。
 */
export interface MusicPlayer {
  /** 尝试播放（会淡入到目标音量） */
  play(): void;
  /** 淡出并暂停 */
  pause(): void;
  /** 立刻停止（进游戏时用，不留尾巴） */
  halt(): void;
  /** 是否允许播放：进游戏时设为 false，回菜单设回 true */
  setActive(active: boolean): void;
  setVolume(volume: number): void;
  readonly playing: boolean;
  dispose(): void;
}

/** 跳过前奏空白，直接从 3.5 秒开始（菜单音乐用；BGM 传 0） */
const MENU_START_AT = 3.5;

export function createMusic(
  url: string,
  initialVolume = 0.38,
  startAt = MENU_START_AT,
  seamlessLoop = false,
): MusicPlayer {
  const START_AT = Math.max(0, startAt);
  const audio = new Audio(url);
  // Menu music keeps its intentional intro offset; level BGM uses native looping
  // on a pre-crossfaded asset so there is no timer-driven 15-second restart.
  audio.loop = seamlessLoop;
  audio.preload = 'auto';
  audio.volume = 0;
  audio.crossOrigin = 'anonymous';

  let target = initialVolume;
  let fadeTimer = 0;
  let pauseTimer = 0;
  let armed = false;
  let active = true;

  const seekToStart = (): void => {
    try {
      if (audio.currentTime < START_AT) audio.currentTime = START_AT;
    } catch {
      /* 元数据还没加载好，忽略 */
    }
  };

  if (!seamlessLoop) {
    audio.addEventListener('ended', () => {
      seekToStart();
      void audio.play().catch(() => {});
    });
    audio.addEventListener('loadedmetadata', seekToStart);
  }

  function fadeTo(value: number, durationMs = 1200): void {
    if (fadeTimer) window.clearInterval(fadeTimer);
    const start = audio.volume;
    const diff = value - start;
    const steps = Math.max(1, Math.round(durationMs / 40));
    let step = 0;

    fadeTimer = window.setInterval(() => {
      step += 1;
      const next = start + diff * (step / steps);
      audio.volume = Math.max(0, Math.min(1, next));
      if (step >= steps) {
        window.clearInterval(fadeTimer);
        fadeTimer = 0;
      }
    }, 40);
  }

  function armGesture(): void {
    if (armed) return;
    armed = true;
    const resume = (): void => {
      window.removeEventListener('pointerdown', resume, true);
      armed = false;
      // 进游戏之后不再因为点击把音乐捞回来
      if (!active) return;
      if (audio.paused) {
        seekToStart();
        void audio.play().then(() => fadeTo(target)).catch(() => {});
      }
    };
    window.addEventListener('pointerdown', resume, true);
  }

  return {
    get playing() {
      return !audio.paused;
    },
    play() {
      if (!active) return;
      if (pauseTimer) window.clearTimeout(pauseTimer);
      pauseTimer = 0;
      seekToStart();
      audio.play().then(() => fadeTo(target)).catch(() => {
        // 被自动播放策略挡住，等下一次点击
        armGesture();
      });
    },
    pause() {
      if (pauseTimer) window.clearTimeout(pauseTimer);
      fadeTo(0, 700);
      pauseTimer = window.setTimeout(() => {
        pauseTimer = 0;
        if (audio.volume <= 0.01) audio.pause();
      }, 760);
    },
    halt() {
      if (fadeTimer) window.clearInterval(fadeTimer);
      if (pauseTimer) window.clearTimeout(pauseTimer);
      pauseTimer = 0;
      fadeTimer = 0;
      audio.volume = 0;
      audio.pause();
    },
    setActive(next: boolean) {
      active = next;
      if (!next) {
        if (fadeTimer) window.clearInterval(fadeTimer);
        fadeTimer = 0;
        audio.volume = 0;
        audio.pause();
      }
    },
    setVolume(volume: number) {
      target = Math.max(0, Math.min(1, volume));
      if (!audio.paused) fadeTo(target, 300);
    },
    dispose() {
      if (fadeTimer) window.clearInterval(fadeTimer);
      if (pauseTimer) window.clearTimeout(pauseTimer);
      pauseTimer = 0;
      audio.pause();
      audio.src = '';
    },
  };
}
