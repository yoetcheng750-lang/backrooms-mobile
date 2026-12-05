/**
 * 全部音效都用 WebAudio 现场合成，仓库里不放任何音频文件。
 * - 荧光灯嗡鸣：100Hz 锯齿 + 50Hz 正弦，过 lowpass，带缓慢起伏
 * - 脚步：白噪声 burst 过 bandpass
 * - 心跳：低频正弦双击，实体越近越快
 * - 远处金属声：滤波噪声 + 短延迟，随机触发
 */
export interface AudioState {
  /** 玩家速度（米/秒） */
  speed: number;
  /** 0..1，实体越近越大 */
  stress: number;
  /** 实体状态，用于判断是否加"追击"的低频压迫音 */
  mode: string;
  /** 是否蹲着（影响脚步间隔与音量） */
  crouching?: boolean;
  /** 触发一次真实录音的脚步（由采样层播放） */
  onFootstep?: (loudness: number) => void;
}

export interface AudioRig {
  readonly running: boolean;
  start(): Promise<void>;
  setVolume(value: number): void;
  update(dt: number, state: AudioState): void;
  /** 被抓的那一下：低频重击 + 噪声爆裂 */
  impact(): void;
  dispose(): void;
}

export interface AudioOptions {
  /** 0..1，默认 0.85 */
  volume?: number;
}

export function createAudio(options: AudioOptions = {}): AudioRig {
  let volume = Math.max(0, Math.min(1, options.volume ?? 0.85));
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let humGain: GainNode | null = null;
  let noise: AudioBuffer | null = null;

  let stepAccumulator = 0;
  let beatTimer = 0;
  let metalTimer = 12;
  let running = false;

  function makeNoise(context: AudioContext): AudioBuffer {
    const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  function startHum(context: AudioContext, out: GainNode): GainNode {
    const gain = context.createGain();
    gain.gain.value = 0.028;

    const saw = context.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = 100;

    const sine = context.createOscillator();
    sine.type = 'sine';
    sine.frequency.value = 49.6;

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 165;
    filter.Q.value = 0.8;

    saw.connect(filter);
    sine.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    saw.start();
    sine.start();
    return gain;
  }

  function noiseBurst(
    context: AudioContext,
    out: GainNode,
    duration: number,
    frequency: number,
    q: number,
    peak: number,
    type: BiquadFilterType = 'bandpass',
  ): void {
    if (!noise) return;
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;

    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;

    const gain = context.createGain();
    const now = context.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    source.start(now);
    source.stop(now + duration + 0.02);
  }

  function thump(context: AudioContext, out: GainNode, at: number, strength: number): void {
    const osc = context.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(58, at);
    osc.frequency.exponentialRampToValueAtTime(34, at + 0.16);

    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.2 * strength, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.26);

    osc.connect(gain);
    gain.connect(out);
    osc.start(at);
    osc.stop(at + 0.3);
  }

  return {
    get running() {
      return running;
    },

    async start() {
      if (ctx && ctx.state === 'running' && running) return;
      const Ctor = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;

      // 复用已有 context，被挂起就再 resume 一次
      const context = ctx ?? new Ctor();
      ctx = context;

      try {
        await context.resume();
      } catch {
        /* 手势上下文不足时忽略，下次点击再试 */
      }

      if (context.state !== 'running') return;

      if (!noise) noise = makeNoise(context);

      if (!master) {
        master = context.createGain();
        master.gain.value = volume;
        master.connect(context.destination);
        humGain = startHum(context, master);
        // 进场提示音：一声低沉闷响，确认真的出声了
        thump(context, master, context.currentTime, 0.8);
      }

      running = true;
    },

    setVolume(value) {
      volume = Math.max(0, Math.min(1, value));
      if (master) master.gain.value = volume;
    },

    update(dt: number, state: AudioState) {
      if (!ctx || !master || running === false) return;

      // 灯管嗡鸣随压力轻微变亮
      if (humGain) {
        const target = 0.026 + state.stress * 0.02;
        humGain.gain.value += (target - humGain.gain.value) * Math.min(1, dt * 3);
      }

      // 脚步：速度越快越密；有真实采样时交给采样层，合成音只做兜底
      if (state.speed > 0.35) {
        const stride = state.crouching ? 2.7 : 2.1;
        stepAccumulator += state.speed * dt;
        if (stepAccumulator > stride) {
          stepAccumulator = 0;
          const loudness = Math.min(1, 0.28 + state.speed * 0.16);
          if (state.onFootstep) state.onFootstep(loudness);
          else noiseBurst(ctx, master, 0.095, 820 + Math.random() * 240, 1.4, 0.085);
        }
      } else {
        stepAccumulator = Math.min(stepAccumulator, 1.4);
      }

      // 心跳：追逐时最明显
      if (state.stress > 0.18) {
        beatTimer -= dt;
        if (beatTimer <= 0) {
          const interval = 1.15 - state.stress * 0.62;
          beatTimer = Math.max(0.42, interval);
          const now = ctx.currentTime;
          const strength = 0.4 + state.stress * 0.6;
          thump(ctx, master, now, strength);
          thump(ctx, master, now + 0.19, strength * 0.7);
        }
      } else {
        beatTimer = Math.min(beatTimer, 0.6);
      }

      // 远处金属声：随机、安静、只用来撑空间感
      metalTimer -= dt;
      if (metalTimer <= 0) {
        metalTimer = 11 + Math.random() * 17;
        noiseBurst(ctx, master, 0.5, 1500 + Math.random() * 1800, 6, 0.016, 'highpass');
        if (Math.random() > 0.55) {
          window.setTimeout(() => {
            if (ctx && master) noiseBurst(ctx, master, 0.4, 900 + Math.random() * 900, 5, 0.012, 'highpass');
          }, 260 + Math.random() * 380);
        }
      }
    },

    impact() {
      if (!ctx || !master) return;
      const now = ctx.currentTime;
      thump(ctx, master, now, 1.6);
      thump(ctx, master, now + 0.08, 1.2);
      noiseBurst(ctx, master, 0.42, 240, 0.9, 0.3, 'lowpass');
      noiseBurst(ctx, master, 0.18, 2400, 3.5, 0.12, 'highpass');
    },
    dispose() {
      running = false;
      humGain = null;
      master = null;
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
      ctx = null;
    },
  };
}
