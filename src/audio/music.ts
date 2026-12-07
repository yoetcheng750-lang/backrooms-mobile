/**
 * 背景音乐播放器。
 *
 * 两条路径：
 *
 * 1. `seamlessLoop = true`（关卡 BGM）：素材本身已做过首尾交叉淡化，
 *    直接用 <audio loop> 原生循环，零开销。
 *
 * 2. `seamlessLoop = false`（主菜单这类需要跳过前奏、或素材循环点不完美的）：
 *    用**两个 <audio> 实例交替**。当前实例播到剩余 CROSSFADE 秒时，
 *    让另一个从起点开始并淡入，同时把当前实例淡出，播完即暂停。
 *    这样交接发生在音乐内部而不是「播完之后」，
 *    不会出现 ended 事件后 seek + play 造成的空档。
 *
 * 浏览器要求用户手势后才能出声，所以 play() 失败时会挂一次性的点击监听重试。
 */
export interface MusicPlayer {
  /** 尝试播放（会淡入到目标音量） */
  play(): void;
  /** 淡出并暂停 */
  pause(): void;
  /** 立刻停止（进游戏时用，不留尾巴） */
  halt(): void;
  /** Stop and rewind; unlike pause, the next play starts from the beginning. */
  rewind(): void;
  /** 是否允许播放：进游戏时设为 false，回菜单设回 true */
  setActive(active: boolean): void;
  setVolume(volume: number): void;
  readonly playing: boolean;
  dispose(): void;
}

/** 跳过前奏空白，直接从 3.5 秒开始（菜单音乐用；BGM 传 0） */
const MENU_START_AT = 3.5;

/** 音量淡变步进间隔（毫秒） */
const FADE_STEP_MS = 40;

/** 交叉淡化时长：交接从音乐结束前这么久开始，要明显长于解码/起播延迟 */
const CROSSFADE_SECONDS = 2.2;

/** 检查剩余时间的间隔；比 crossfade 时长小一个量级，保证不会错过窗口 */
const WATCH_INTERVAL_MS = 120;

export function createMusic(
  url: string,
  initialVolume = 0.38,
  startAt = MENU_START_AT,
  seamlessLoop = false,
): MusicPlayer {
  const START_AT = Math.max(0, startAt);

  // 无缝模式（关卡 BGM）只需要一个实例；交叉淡化模式需要两个。
  const players: HTMLAudioElement[] = [new Audio(url)];
  if (!seamlessLoop) players.push(new Audio(url));

  for (const audio of players) {
    // 交叉淡化模式必须关掉原生 loop，否则当前实例会自己回卷和淡出打架。
    audio.loop = seamlessLoop;
    audio.preload = 'auto';
    audio.volume = 0;
    audio.crossOrigin = 'anonymous';
  }

  const primary = players[0]!;
  let current = 0;
  let target = initialVolume;
  let fadeTimer = 0;
  let pauseTimer = 0;
  let watchTimer = 0;
  let armed = false;
  let active = true;
  let wanted = false;
  let generation = 0;
  let crossTimer = 0;
  /** 正在交接时不要再启动第二次 */
  let crossing = false;
  let disposed = false;

  const seekToStart = (audio: HTMLAudioElement): void => {
    try {
      if (audio.currentTime < START_AT) audio.currentTime = START_AT;
    } catch {
      /* 元数据还没加载好，忽略 */
    }
  };

  if (seamlessLoop) {
    seekToStart(primary);
    primary.addEventListener('loadedmetadata', () => seekToStart(primary));
  } else {
    // 交叉淡化模式下「播完」是异常情况（正常应该在结束前就交接了）。
    // 真发生了就从起点重来，至少不会静音。
    for (const audio of players) {
      audio.addEventListener('ended', () => {
        if (!active || !wanted || audio !== players[current]) return;
        seekToStart(audio);
        void audio.play().catch(() => {});
      });
      audio.addEventListener('loadedmetadata', () => seekToStart(audio));
    }
  }

  /** 把某个实例的音量在 durationMs 内推到 value，其余实例同步收敛到 0 */
  function fadeTo(value: number, durationMs = 1200, keep = current): void {
    if (fadeTimer) window.clearInterval(fadeTimer);
    const starts = players.map((audio) => audio.volume);
    const goals = players.map((_, index) => (index === keep ? value : 0));
    const steps = Math.max(1, Math.round(durationMs / FADE_STEP_MS));
    let step = 0;

    fadeTimer = window.setInterval(() => {
      step += 1;
      const ratio = step / steps;
      players.forEach((audio, index) => {
        const from = starts[index] ?? 0;
        const to = goals[index] ?? 0;
        audio.volume = Math.max(0, Math.min(1, from + (to - from) * ratio));
      });
      if (step >= steps) {
        window.clearInterval(fadeTimer);
        fadeTimer = 0;
      }
    }, FADE_STEP_MS);
  }

  /** 主实例播到剩余 CROSSFADE_SECONDS 秒时，交接给另一个实例 */
  function startCrossfade(): void {
    if (crossing || !active || !wanted) return;
    // 单实例（seamlessLoop 模式）时 (current+1) % 1 === current，
    // from 和 next 会是同一个元素，等于把正在放的歌重置回开头。
    // watch() 虽然不会在单实例下启动，这里仍然守一道。
    if (players.length < 2) return;
    const from = players[current];
    const nextIndex = (current + 1) % players.length;
    const next = players[nextIndex];
    if (!from || !next) return;

    crossing = true;
    try {
      next.currentTime = START_AT;
    } catch {
      /* 未就绪就从头开始 */
    }
    next.volume = 0;
    const token = generation;
    void next.play().then(() => {
      if (token !== generation || !wanted || !active) return;
      // 交接期间由 fadeTo 同时压低旧实例、抬高新实例
      fadeTo(target, CROSSFADE_SECONDS * 1000, nextIndex);
      current = nextIndex;
      crossTimer = window.setTimeout(() => {
        crossTimer = 0;
        if (token !== generation) return;
        from.pause();
        from.volume = 0;
        crossing = false;
      }, CROSSFADE_SECONDS * 1000 + 80);
    }).catch(() => {
      if (token === generation) crossing = false;
    });
  }

  function watch(): void {
    if (watchTimer || seamlessLoop) return;
    watchTimer = window.setInterval(() => {
      if (!active) return;
      const audio = players[current];
      if (!audio || audio.paused) return;
      const { duration, currentTime } = audio;
      if (!Number.isFinite(duration) || duration <= 0) return;
      if (duration - currentTime <= CROSSFADE_SECONDS) startCrossfade();
    }, WATCH_INTERVAL_MS);
  }

  /**
   * 被自动播放策略挡住时挂一次性的点击重试。
   * 监听器要能被 halt / dispose 主动摘掉 —— 否则进关卡时挂上的监听
   * 会在回菜单后仍然存在，用户任意一次点击就把关卡 BGM 从暂停处捞起来，
   * 和菜单 BGM 叠在一起。
   */
  let pendingResume: (() => void) | undefined;

  function disarmGesture(): void {
    if (!pendingResume) return;
    window.removeEventListener('pointerdown', pendingResume, true);
    pendingResume = undefined;
    armed = false;
  }

  function armGesture(): void {
    if (armed || !active || !wanted) return;
    armed = true;
    const resume = (): void => {
      window.removeEventListener('pointerdown', resume, true);
      pendingResume = undefined;
      armed = false;
      // 进游戏之后不再因为点击把音乐捞回来
      if (!active || !wanted) return;
      const token = generation;
      const audio = players[current]!;
      if (audio.paused) {
        seekToStart(audio);
        void audio.play().then(() => { if (token === generation && wanted && active) { fadeTo(target); watch(); } }).catch(() => {});
      }
    };
    pendingResume = resume;
    window.addEventListener('pointerdown', resume, true);
  }

  return {
    get playing() {
      return players.some((audio) => !audio.paused);
    },
    play() {
      if (disposed || !active || (wanted && players.some(audio => !audio.paused))) return;
      wanted = true;
      const token = ++generation;
      if (pauseTimer) window.clearTimeout(pauseTimer);
      pauseTimer = 0;
      const audio = players[current]!;
      seekToStart(audio);
      void audio.play().then(() => {
        if (token !== generation || !wanted || !active) return;
        fadeTo(target);
        watch();
      }).catch(() => {
        // 被自动播放策略挡住，等下一次点击
        if (token === generation && wanted && active) armGesture();
      });
    },
    pause() {
      if (disposed || !wanted && players.every(audio => audio.paused)) return;
      wanted = false; generation++; disarmGesture();
      if (crossTimer) window.clearTimeout(crossTimer); crossTimer = 0; crossing = false;
      if (pauseTimer) window.clearTimeout(pauseTimer);
      if (watchTimer) window.clearInterval(watchTimer); watchTimer = 0;
      fadeTo(0, 700);
      pauseTimer = window.setTimeout(() => {
        pauseTimer = 0;
        if (players.every((audio) => audio.volume <= 0.01)) {
          for (const audio of players) audio.pause();
        }
      }, 760);
    },
    halt() {
      wanted = false; generation++; disarmGesture();
      if (crossTimer) window.clearTimeout(crossTimer); crossTimer = 0; crossing = false;
      disarmGesture();
      if (fadeTimer) window.clearInterval(fadeTimer);
      if (pauseTimer) window.clearTimeout(pauseTimer);
      if (watchTimer) window.clearInterval(watchTimer);
      pauseTimer = 0;
      fadeTimer = 0;
      watchTimer = 0;
      crossing = false;
      for (const audio of players) {
        audio.volume = 0;
        audio.pause();
      }
    },
    rewind() {
      if (disposed) return;
      wanted = false; generation++; disarmGesture();
      if (crossTimer) window.clearTimeout(crossTimer); crossTimer=0; crossing=false;
      if (fadeTimer) window.clearInterval(fadeTimer); fadeTimer=0;
      if (pauseTimer) window.clearTimeout(pauseTimer); pauseTimer=0;
      if (watchTimer) window.clearInterval(watchTimer); watchTimer=0;
      current=0;
      for (const audio of players) { audio.pause(); audio.volume=0; try { audio.currentTime=START_AT; } catch { /* metadata pending */ } }
    },
    setActive(next: boolean) {
      if (disposed) return;
      active = next;
      if (!next) {
        wanted = false; generation++;
        if (crossTimer) window.clearTimeout(crossTimer); crossTimer = 0; crossing = false;
        disarmGesture();
        if (fadeTimer) window.clearInterval(fadeTimer);
        if (pauseTimer) window.clearTimeout(pauseTimer); pauseTimer = 0;
        if (watchTimer) window.clearInterval(watchTimer);
        fadeTimer = 0;
        watchTimer = 0;
        crossing = false;
        for (const audio of players) {
          audio.volume = 0;
          audio.pause();
        }
      }
    },
    setVolume(volume: number) {
      target = Math.max(0, Math.min(1, volume));
      if (wanted && active && players[current] && !players[current]!.paused) fadeTo(target, 300);
    },
    dispose() {
      if (disposed) return;
      disposed = true; active = false;
      wanted = false; generation++; disarmGesture();
      if (crossTimer) window.clearTimeout(crossTimer); crossTimer = 0; crossing = false;
      disarmGesture();
      if (fadeTimer) window.clearInterval(fadeTimer);
      if (pauseTimer) window.clearTimeout(pauseTimer);
      if (watchTimer) window.clearInterval(watchTimer);
      pauseTimer = 0;
      fadeTimer = 0;
      watchTimer = 0;
      for (const audio of players) {
        audio.pause();
        audio.src = '';
      }
    },
  };
}
