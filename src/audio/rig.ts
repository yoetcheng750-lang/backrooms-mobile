import type { MoveMode } from '../logic/player';
import { createFootsteps } from './footsteps';
import { createDangerAudio, type ThreatPosition } from './danger';

/** Procedural environment and interaction layers mixed with the recorded samples. */
export type AudioCue = 'switch' | 'door' | 'locker' | 'paper' | 'battery' | 'power' | 'blocked' | 'empty';

export interface AudioState {
  /** 玩家速度（米/秒） */
  speed: number;
  /** 0..1，实体越近越大 */
  stress: number;
  /** 实体状态，用于判断是否加"追击"的低频压迫音 */
  mode: string;
  powered?: boolean;
  /** 碰撞处理后的移动档位，用于播放脚步。 */
  movement?: MoveMode;
  exhausted?: boolean;
  threat?: ThreatPosition;
}

export interface AudioRig {
  readonly running: boolean;
  start(): Promise<void>;
  setVolume(value: number): void;
  setPaused(value: boolean): void;
  stopFootsteps(): void;
  cue(name: AudioCue): void;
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
  let airGain: GainNode | null = null;
  let pressureGain: GainNode | null = null;
  let paused = false;
  let noise: AudioBuffer | null = null;

  let footsteps: ReturnType<typeof createFootsteps> | null = null;
  let danger: ReturnType<typeof createDangerAudio> | null = null;
  let beatTimer = 0;
  let metalTimer = 12;
  let running = false;
  let disposed = false;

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

  function startLayers(context: AudioContext, out: GainNode): void {
    const air = context.createBufferSource();
    air.buffer = noise;
    air.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 142;
    filter.Q.value = 0.42;
    airGain = context.createGain();
    airGain.gain.value = 0.019;
    air.connect(filter).connect(airGain).connect(out);
    air.start();

    const rumble = context.createOscillator();
    rumble.type = 'triangle';
    rumble.frequency.value = 41;
    pressureGain = context.createGain();
    pressureGain.gain.value = 0;
    rumble.connect(pressureGain).connect(out);
    rumble.start();
  }

  function noiseBurst(
    context: AudioContext,
    out: GainNode,
    duration: number,
    frequency: number,
    q: number,
    peak: number,
    type: BiquadFilterType = 'bandpass',
    pan = 0,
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
    if (pan) {
      const stereo = context.createStereoPanner();
      stereo.pan.value = Math.max(-1, Math.min(1, pan));
      gain.connect(stereo).connect(out);
    } else gain.connect(out);
    source.start(now, Math.random() * 0.8);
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
      if (paused || disposed || (ctx?.state === 'running' && running)) return;
      const Ctor = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;

      // 复用已有 context，被挂起就再 resume 一次
      const context = ctx ?? new Ctor({ latencyHint: 'interactive' });
      ctx = context;

      try {
        await context.resume();
      } catch {
        /* 手势上下文不足时忽略，下次点击再试 */
      }

      if (context.state !== 'running' || ctx !== context || paused) return;

      if (!noise) noise = makeNoise(context);

      if (!master) {
        master = context.createGain();
        master.gain.value = volume;
        master.connect(context.destination);
        footsteps = createFootsteps(context, master, noise);
        danger = createDangerAudio(context, master, noise);
        humGain = startHum(context, master);
        startLayers(context, master);
        // 进场提示音：一声低沉闷响，确认真的出声了
        thump(context, master, context.currentTime, 0.8);
      }

      running = true;
    },

    setVolume(value) {
      volume = Math.max(0, Math.min(1, value));
      if (master && ctx && !paused) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.035);
    },

    setPaused(value) {
      paused = value;
      if (value) {
        footsteps?.reset();
        danger?.reset();
      }
      const context = ctx;
      if (!context || !master || disposed) return;
      master.gain.setTargetAtTime(value ? 0 : volume, context.currentTime, 0.025);
    },

    stopFootsteps() { footsteps?.reset(); },

    cue(name) {
      if (!ctx || !master || !running || paused) return;
      const now = ctx.currentTime;
      switch (name) {
        case 'blocked':
          noiseBurst(ctx, master, 0.105, 390, 1.45, 0.08);
          break;
        case 'empty':
          noiseBurst(ctx, master, 0.042, 740, 1.15, 0.039);
          break;
        case 'switch':
          noiseBurst(ctx, master, 0.055, 1900, 1.1, 0.082, 'highpass');
          break;
        case 'power':
          thump(ctx, master, now, 0.72);
          thump(ctx, master, now + 0.17, 0.46);
          noiseBurst(ctx, master, 0.31, 740, 1.6, 0.14);
          break;
        case 'door':
          thump(ctx, master, now, 0.58);
          noiseBurst(ctx, master, 0.42, 285, 1.9, 0.13);
          break;
        case 'locker':
          noiseBurst(ctx, master, 0.23, 1180, 2.4, 0.13);
          break;
        case 'paper':
          noiseBurst(ctx, master, 0.165, 3140, 0.75, 0.105);
          break;
        case 'battery':
          noiseBurst(ctx, master, 0.095, 2420, 1.7, 0.095);
          thump(ctx, master, now + 0.08, 0.18);
          break;
      }
    },

    update(dt: number, state: AudioState) {
      if (!ctx || !master || !running || paused) return;

      // 灯管嗡鸣随压力轻微变亮
      if (humGain) {
        const target = (state.powered ? 0.034 : 0.023) + state.stress * 0.014;
        humGain.gain.value += (target - humGain.gain.value) * Math.min(1, dt * 3);
      }

      if (pressureGain) {
        const target = state.stress * (state.mode === 'chase' ? 0.045 : 0.021);
        pressureGain.gain.value += (target - pressureGain.gain.value) * Math.min(1, dt * 2);
      }
      if (airGain) airGain.gain.value = 0.018 + 0.005 * Math.sin(ctx.currentTime * 0.25);

      footsteps?.update(dt, state.speed, state.movement ?? 'idle');
      danger?.update(dt, state.threat, state.mode === 'chase', state.exhausted ?? false);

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
        noiseBurst(ctx, master, 0.44, 1250 + Math.random() * 850, 5, 0.035, 'bandpass', Math.random() * 1.6 - 0.8);
        if (Math.random() > 0.55) {
          window.setTimeout(() => {
            if (ctx && master && !paused) noiseBurst(ctx, master, 0.4, 900 + Math.random() * 900, 5, 0.012, 'highpass');
          }, 260 + Math.random() * 380);
        }
      }
    },

    impact() {
      if (!ctx || !master) return;
      footsteps?.reset();
      danger?.grab();
      const now = ctx.currentTime;
      thump(ctx, master, now, 1.6);
      thump(ctx, master, now + 0.08, 1.2);
      noiseBurst(ctx, master, 0.42, 240, 0.9, 0.3, 'lowpass');
      noiseBurst(ctx, master, 0.18, 2400, 3.5, 0.12, 'highpass');
    },
    dispose() {
      disposed = true;
      running = false;
      footsteps?.dispose();
      footsteps = null;
      danger?.dispose();
      danger = null;
      humGain = airGain = pressureGain = null;
      master = null;
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
      ctx = null;
    },
  };
}
