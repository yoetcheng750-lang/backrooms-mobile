/**
 * 主菜单音乐：一个 <audio> 元素 + 淡入淡出。
 * 浏览器要求用户手势后才能出声，所以 play() 失败时会挂一次性的点击监听重试。
 */
export interface MusicPlayer {
  /** 尝试播放（会淡入到目标音量） */
  play(): void;
  /** 淡出并暂停 */
  pause(): void;
  setVolume(volume: number): void;
  readonly playing: boolean;
  dispose(): void;
}

/** 跳过前奏空白，直接从 3.5 秒开始 */
const START_AT = 3.5;

export function createMusic(url: string, initialVolume = 0.38): MusicPlayer {
  const audio = new Audio(url);
  audio.loop = false; // 自己控制循环点，才能每次回到 START_AT
  audio.preload = 'auto';
  audio.volume = 0;
  audio.crossOrigin = 'anonymous';

  let target = initialVolume;
  let fadeTimer = 0;
  let armed = false;

  const seekToStart = (): void => {
    try {
      if (audio.currentTime < START_AT) audio.currentTime = START_AT;
    } catch {
      /* 元数据还没加载好，忽略 */
    }
  };

  audio.addEventListener('ended', () => {
    seekToStart();
    void audio.play().catch(() => {});
  });
  audio.addEventListener('loadedmetadata', seekToStart);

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
      seekToStart();
      audio.play().then(() => fadeTo(target)).catch(() => {
        // 被自动播放策略挡住，等下一次点击
        armGesture();
      });
    },
    pause() {
      fadeTo(0, 700);
      window.setTimeout(() => {
        if (audio.volume <= 0.01) audio.pause();
      }, 760);
    },
    setVolume(volume: number) {
      target = Math.max(0, Math.min(1, volume));
      if (!audio.paused) fadeTo(target, 300);
    },
    dispose() {
      if (fadeTimer) window.clearInterval(fadeTimer);
      audio.pause();
      audio.src = '';
    },
  };
}
