import type { MoveMode } from '../logic/player';
import { createEventAudio } from './events';
import type { EntityKind } from '../logic/entity';
import { createFootsteps } from './footsteps';
import { createDangerAudio, type ThreatPosition } from './danger';

/** Procedural environment and interaction layers mixed with the recorded samples. */
export type AudioCue =
  | 'switch' | 'door' | 'locker' | 'paper' | 'battery' | 'power'
  | 'blocked' | 'empty' | 'pipe' | 'steam' | 'alarm' | 'exit'
  /** 拧动阀门：金属摩擦 + 阻尼感的吱呀 */
  | 'valve'
  /** 卷帘门启动：链条拉动 + 帘片卷起的连续哗啦 */
  | 'shutter'
  /** 梦魇刷出：短促的追逐 stinger */
  | 'dream'
  /** 成就解锁：两声上扬的清脆电子音，模仿 Steam 成就提示 */
  | 'achievement'
  /** 心跳：一记闷响的「咚」 */
  | 'heart' | 'phantom-step' | 'radio-static';

export interface AudioLampSource {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly distance: number;
  readonly walls: number;
  readonly output: number;
}

export interface AudioListenerPosition {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch: number;
}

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
  listener?: AudioListenerPosition;
  lights?: readonly AudioLampSource[];
  hidden?: boolean;
  sanityLost?: boolean;
  sanity?: number;
  chaseMix?: number;
  bacteriaChase?: boolean;
}

export interface AudioRig {
  readonly running: boolean;
  start(): Promise<void>;
  setVolume(value: number): void;
  setMix(steps: number, entities: number, environment: number): void;
  setPaused(value: boolean): void;
  stopFootsteps(): void;
  cue(name: AudioCue, point?: { x: number; z: number }): void;
  update(dt: number, state: AudioState): void;
  /** 被抓的那一下：低频重击 + 噪声爆裂 */
  impact(kind?: EntityKind): void;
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
  let normalMix: GainNode | null = null;
  let footstepMix: GainNode | null = null;
  let dangerMix: GainNode | null = null;
  let stepVolume = 1, entityVolume = 1, environmentVolume = 1;
  let events: ReturnType<typeof createEventAudio> | null = null;
  let sanityLost = false;
  let hum: ReturnType<typeof startHum> | null = null;
  let airGain: GainNode | null = null;
  let pressureGain: GainNode | null = null;
  let ventGain: GainNode | null = null;
  let paused = false;
  let noise: AudioBuffer | null = null;

  let footsteps: ReturnType<typeof createFootsteps> | null = null;
  let danger: ReturnType<typeof createDangerAudio> | null = null;
  let metalTimer = 12;
  let previousLampOutput = 1;
  let lastLampKey = '';
  let running = false;
  let disposed = false;
  const cueTimers = new Set<number>();
  function scheduleCue(action: () => void, delay: number): void {
    const id = window.setTimeout(() => {
      cueTimers.delete(id);
      if (!disposed && !paused) action();
    }, delay);
    cueTimers.add(id);
  }
  function cancelCues(): void {
    for (const id of cueTimers) window.clearTimeout(id);
    cueTimers.clear();
  }

  function makeNoise(context: AudioContext): AudioBuffer {
    const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  function startHum(context: AudioContext, out: GainNode) {
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 165;
    filter.Q.value = 0.8;

    const saw = context.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = 100;
    const sine = context.createOscillator();
    sine.type = 'sine';
    sine.frequency.value = 49.6;
    saw.connect(filter);
    sine.connect(filter);

    const branches = Array.from({ length: 3 }, () => {
      const gain = context.createGain();
      gain.gain.value = 0;
      const panner = typeof context.createPanner === 'function' ? context.createPanner() : null;
      if (panner) {
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'inverse';
        panner.refDistance = 4;
        panner.maxDistance = 38;
        panner.rolloffFactor = 0.35;
        gain.connect(panner).connect(out);
      } else gain.connect(out);
      filter.connect(gain);
      return { gain, panner };
    });

    // 没有可定位灯源时保留极轻的室内电气底色。
    const fallback = context.createGain();
    fallback.gain.value = 0.007;
    filter.connect(fallback).connect(out);
    saw.start();
    sine.start();

    let recorded: AudioBufferSourceNode | undefined;
    let recordedGain: GainNode | undefined;
    const controller = new AbortController();
    void fetch(`${import.meta.env.BASE_URL}audio/hum/fluorescent-loop.ogg`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('可选荧光灯录音不存在');
        return response.arrayBuffer();
      })
      .then((bytes) => context.decodeAudioData(bytes))
      .then((buffer) => {
        if (controller.signal.aborted || context.state === 'closed') return;
        recorded = context.createBufferSource();
        recorded.buffer = buffer;
        recorded.loop = true;
        const recordedFilter = context.createBiquadFilter();
        recordedFilter.type = 'lowpass';
        recordedFilter.frequency.value = 180;
        recordedGain = context.createGain();
        recordedGain.gain.value = 0.12;
        recorded.connect(recordedFilter).connect(recordedGain).connect(out);
        recorded.start();
      })
      .catch(() => { /* 未提供真实录音时完全使用程序合成层。 */ });

    return {
      update(dt: number, lights: readonly AudioLampSource[] | undefined, powered: boolean, stress: number) {
        const selected = (lights ?? []).slice(0, 3);
        let flicker = 0;
        let weightSum = 0;
        for (let i = 0; i < branches.length; i += 1) {
          const branch = branches[i]!;
          const light = selected[i];
          if (!light) {
            branch.gain.gain.setTargetAtTime(0, context.currentTime, 0.16);
            continue;
          }
          const attenuation = 1 / (1 + light.distance * 0.16);
          const wallAttenuation = 0.72 ** light.walls;
          const weight = attenuation * wallAttenuation;
          const output = Math.max(0, Math.min(1, light.output));
          const level = (powered ? 0.052 : 0.039) * weight * (0.42 + output * 0.58);
          branch.gain.gain.setTargetAtTime(level, context.currentTime, 0.12);
          if (branch.panner) {
            const p = branch.panner;
            const t = context.currentTime;
            p.positionX.setTargetAtTime(light.x, t, 0.06);
            p.positionY.setTargetAtTime(light.y, t, 0.06);
            p.positionZ.setTargetAtTime(light.z, t, 0.06);
          }
          flicker += (1 - output) * weight;
          weightSum += weight;
        }
        const flickerAmount = weightSum > 0 ? flicker / weightSum : 0;
        const baseHz = 100 + flickerAmount * 2.1 + stress * 0.45;
        saw.frequency.setTargetAtTime(baseHz, context.currentTime, 0.2);
        sine.frequency.setTargetAtTime(49.6 + flickerAmount * 0.48, context.currentTime, 0.2);
        filter.frequency.setTargetAtTime(155 + flickerAmount * 58, context.currentTime, 0.25);
        fallback.gain.setTargetAtTime(selected.length ? 0.0025 : 0.008 + stress * 0.002, context.currentTime, 0.2);
        if (recordedGain) recordedGain.gain.setTargetAtTime(selected.length ? 0.1 : 0.055, context.currentTime, 0.3);
        void dt;
      },
      dispose() {
        controller.abort();
        try { saw.stop(); sine.stop(); recorded?.stop(); } catch { /* 已停止的节点无需再次处理。 */ }
      },
    };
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

    const vent = context.createBufferSource();
    vent.buffer = noise;
    vent.loop = true;
    const ventFilter = context.createBiquadFilter();
    ventFilter.type = 'bandpass';
    ventFilter.frequency.value = 680;
    ventFilter.Q.value = 0.28;
    ventGain = context.createGain();
    ventGain.gain.value = 0.0048;
    vent.connect(ventFilter).connect(ventGain).connect(out);
    vent.start();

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
    position?: { x: number; y: number; z: number },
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
    let spatialNode: AudioNode | undefined;
    const now = context.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(gain);
    if (position && typeof context.createPanner === 'function') {
      const panner = context.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1.4;
      panner.maxDistance = 25;
      panner.rolloffFactor = 1.05;
      const t = context.currentTime;
      if (panner.positionX) {
        panner.positionX.setTargetAtTime(position.x, t, 0.04);
        panner.positionY.setTargetAtTime(position.y, t, 0.04);
        panner.positionZ.setTargetAtTime(position.z, t, 0.04);
      } else if (typeof panner.setPosition === 'function') {
        panner.setPosition(position.x, position.y, position.z);
      }
      spatialNode = panner;
      gain.connect(panner).connect(out);
    } else if (pan && typeof context.createStereoPanner === 'function') {
      const stereo = context.createStereoPanner();
      stereo.pan.value = Math.max(-1, Math.min(1, pan));
      spatialNode = stereo;
      gain.connect(stereo).connect(out);
    } else gain.connect(out);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
      spatialNode?.disconnect();
    };
    source.start(now, Math.random() * 0.8);
    source.stop(now + duration + 0.02);
  }

  function updateListener(context: AudioContext, listener: AudioListenerPosition | undefined): void {
    if (!listener) return;
    const audioListener = context.listener;
    const now = context.currentTime;
    const set = (param: AudioParam | undefined, value: number) => param?.setTargetAtTime(value, now, 0.035);
    set(audioListener.positionX, listener.x);
    set(audioListener.positionY, listener.y);
    set(audioListener.positionZ, listener.z);
    const cosPitch = Math.cos(listener.pitch);
    const fx = Math.cos(listener.yaw) * cosPitch;
    const fy = Math.sin(listener.pitch);
    const fz = Math.sin(listener.yaw) * cosPitch;
    set(audioListener.forwardX, fx);
    set(audioListener.forwardY, fy);
    set(audioListener.forwardZ, fz);
    set(audioListener.upX, -Math.cos(listener.yaw) * Math.sin(listener.pitch));
    set(audioListener.upY, Math.cos(listener.pitch));
    set(audioListener.upZ, -Math.sin(listener.yaw) * Math.sin(listener.pitch));
    if (!audioListener.positionX && typeof audioListener.setPosition === 'function') {
      audioListener.setPosition(listener.x, listener.y, listener.z);
    }
    if (!audioListener.forwardX && typeof audioListener.setOrientation === 'function') {
      audioListener.setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  /** 卷帘门音效的重复触发闸门（音频时间戳） */
  let shutterUntil = 0;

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
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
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

      if (context.state !== 'running' || ctx !== context || paused || disposed) return;

      if (!noise) noise = makeNoise(context);

      if (!master) {
        master = context.createGain();
        master.gain.value = volume;
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -2;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.12;
        master.connect(limiter).connect(context.destination);
        normalMix = context.createGain();
        normalMix.gain.value = environmentVolume * (sanityLost ? .16 : 1);
        normalMix.connect(master);
        footstepMix = context.createGain();
        footstepMix.gain.value = stepVolume * (sanityLost ? 0.65 : 1);
        footstepMix.connect(master);
        footsteps = createFootsteps(context, footstepMix, noise);
        dangerMix = context.createGain();
        dangerMix.gain.value = entityVolume * (sanityLost ? .16 : 1);
        dangerMix.connect(master);
        events = createEventAudio(context, master, dangerMix);
        danger = createDangerAudio(context, dangerMix, noise);
        hum = startHum(context, normalMix);
        startLayers(context, normalMix);
        // 进场提示音：一声低沉闷响，确认真的出声了
        thump(context, master, context.currentTime, 0.8);
      }

      running = true;
    },

    setVolume(value) {
      volume = Math.max(0, Math.min(1, value));
      if (master && ctx && !paused) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.035);
    },

    setMix(steps, entities, environment) {
      const unit = (n: number): number => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
      stepVolume = unit(steps); entityVolume = unit(entities); environmentVolume = unit(environment);
      if (!ctx) return;
      footstepMix?.gain.setTargetAtTime(stepVolume * (sanityLost ? .65 : 1), ctx.currentTime, .035);
      dangerMix?.gain.setTargetAtTime(entityVolume * (sanityLost ? .16 : 1), ctx.currentTime, .035);
      normalMix?.gain.setTargetAtTime(environmentVolume * (sanityLost ? .16 : 1), ctx.currentTime, .035);
    },
    setPaused(value) {
      if (disposed) return;
      paused = value;
      if (value) {
        cancelCues();
        footsteps?.reset();
        danger?.reset();
        events?.setHum(false);
        events?.setChase(false);
      }
      const context = ctx;
      if (context && master) master.gain.setTargetAtTime(value ? 0 : volume, context.currentTime, 0.025);
      if (!value) void this.start().catch(() => {});
    },

    stopFootsteps() { footsteps?.reset(); },

    cue(name, point) {
      if (!ctx || !normalMix || !running || paused) return;
      const now = ctx.currentTime;
      const position = point ? { ...point, y: 1.1 } : undefined;
      switch (name) {
        case 'phantom-step':
          noiseBurst(ctx, normalMix, .18, 560, 1.4, .25, 'bandpass', 0, position);
          break;
        case 'radio-static':
          noiseBurst(ctx, normalMix, .64, 1850, .8, .16, 'bandpass');
          break;
        case 'pipe':
          thump(ctx, normalMix, now, .48);
          for (let index = 0; index < 3; index += 1) {
            const context = ctx;
            scheduleCue(() => {
              if (ctx === context && normalMix && !paused)
                noiseBurst(context, normalMix, .35, 1900-index*310, 9, .20/(index+1), 'bandpass', 0, position);
            }, 105 * index);
          }
          break;
        case 'steam':
          noiseBurst(ctx, normalMix, .72, 2100, 1.3, .31, 'highpass', 0, position);
          break;
        case 'alarm':
        case 'exit': {
          const pitches = name === 'alarm' ? [510, 640, 510] : [670, 890, 1040];
          for (const [index, pitch] of pitches.entries()) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            let pan: PannerNode | undefined;
            if (position) {
              pan = ctx.createPanner();
              pan.positionX.value = position.x;
              pan.positionY.value = position.y;
              pan.positionZ.value = position.z;
              pan.refDistance = 3;
              pan.panningModel = 'HRTF';
              gain.connect(pan).connect(normalMix);
            } else gain.connect(normalMix);
            const start = now + index * .19;
            osc.type = name === 'alarm' ? 'triangle' : 'sine';
            osc.frequency.value = pitch;
            osc.connect(gain);
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(name === 'alarm' ? .21 : .28, start+.028);
            gain.gain.linearRampToValueAtTime(0, start+.16);
            osc.start(start); osc.stop(start+.17);
            osc.onended = () => { osc.disconnect(); gain.disconnect(); pan?.disconnect(); };
          }
          break;
        }
        case 'blocked':
          noiseBurst(ctx, normalMix, 0.105, 390, 1.45, 0.08);
          break;
        case 'empty':
          noiseBurst(ctx, normalMix, 0.042, 740, 1.15, 0.039);
          break;
        case 'switch':
          noiseBurst(ctx, normalMix, 0.055, 1900, 1.1, 0.082, 'highpass');
          break;
        case 'power':
          thump(ctx, normalMix, now, 0.72);
          thump(ctx, normalMix, now + 0.17, 0.46);
          noiseBurst(ctx, normalMix, 0.31, 740, 1.6, 0.14);
          break;
        case 'door':
          thump(ctx, normalMix, now, 0.58);
          noiseBurst(ctx, normalMix, 0.42, 285, 1.9, 0.13);
          break;
        case 'locker':
          noiseBurst(ctx, normalMix, 0.23, 1180, 2.4, 0.13);
          break;
        case 'paper':
          noiseBurst(ctx, normalMix, 0.165, 3140, 0.75, 0.105);
          break;
        case 'battery':
          noiseBurst(ctx, normalMix, 0.095, 2420, 1.7, 0.095);
          thump(ctx, normalMix, now + 0.08, 0.18);
          break;
        case 'heart': {
          // 单次心跳：低频闷响 + 极短的气流尾
          thump(ctx, master ?? normalMix, now, 0.34);
          noiseBurst(ctx, master ?? normalMix, 0.14, 120, 1.6, 0.045, 'lowpass');
          break;
        }
        case 'achievement': {
          // 两声上行：A5 → E6，各约 0.18 秒，第二声更亮
          for (const [index, freq] of [880, 1318.5].entries()) {
            const context = ctx;
            scheduleCue(() => {
              if (ctx !== context || !normalMix || paused) return;
              const start = context.currentTime;
              for (const [mult, gainValue] of [[1, 0.19], [2, 0.06]] as const) {
                const osc = context.createOscillator();
                const gain = context.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(freq * mult, start);
                osc.connect(gain);
                gain.connect(normalMix!);
                gain.gain.setValueAtTime(0.0001, start);
                gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.008);
                gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
                osc.start(start);
                osc.stop(start + 0.44);
                osc.onended = () => { osc.disconnect(); gain.disconnect(); };
              }
            }, index * 165);
          }
          break;
        }
        case 'dream': {
          // 梦魇刷出：先一记低频压迫，再叠三层上行嘶鸣，制造「被盯上」的瞬间
          thump(ctx, normalMix, now, 0.62);
          for (let index = 0; index < 3; index += 1) {
            const context = ctx;
            scheduleCue(() => {
              if (ctx !== context || !normalMix || paused) return;
              const osc = context.createOscillator();
              const gain = context.createGain();
              let pan: PannerNode | undefined;
              if (position) {
                pan = context.createPanner();
                pan.positionX.value = position.x;
                pan.positionY.value = position.y;
                pan.positionZ.value = position.z;
                pan.refDistance = 5;
                pan.panningModel = 'HRTF';
                gain.connect(pan).connect(normalMix!);
              } else gain.connect(normalMix!);
              const start = context.currentTime;
              osc.type = 'sawtooth';
              osc.frequency.setValueAtTime(88 + index * 34, start);
              osc.frequency.exponentialRampToValueAtTime(230 + index * 90, start + 0.5);
              osc.connect(gain);
              gain.gain.setValueAtTime(0.0001, start);
              gain.gain.exponentialRampToValueAtTime(0.16 / (index + 1), start + 0.04);
              gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.85);
              osc.start(start); osc.stop(start + 0.9);
              osc.onended = () => { osc.disconnect(); gain.disconnect(); pan?.disconnect(); };
            }, 150 * index);
          }
          break;
        }
        case 'valve': {
          // 手轮转动：低频摩擦打底，叠三段逐渐升高的金属吱呀
          noiseBurst(ctx, normalMix, 0.55, 420, 2.6, 0.10, 'bandpass', 0, position);
          for (let index = 0; index < 3; index += 1) {
            const context = ctx;
            scheduleCue(() => {
              if (ctx === context && normalMix && !paused) {
                noiseBurst(context, normalMix, 0.19, 1650 + index * 240, 3.4,
                  0.075 / (index + 1), 'bandpass', 0, position);
              }
            }, 130 * index);
          }
          break;
        }
        case 'shutter': {
          // 卷帘门：先一声重链条拉动，之后按节拍重复金属摩擦，
          // noiseBurst 用的是指数包络，单条长音两秒就听不见了，
          // 所以拆成 7 段 0.9 秒的短促摩擦，间隔 1.4 秒，覆盖开门的前 9 秒。
          // 9 秒窗口内重复触发会叠成两串，用时间戳短路掉。
          if (now < shutterUntil) break;
          shutterUntil = now + 9.2;
          thump(ctx, normalMix, now, 0.42);
          for (let index = 0; index < 7; index += 1) {
            const context = ctx;
            scheduleCue(() => {
              if (ctx !== context || !normalMix || paused) return;
              noiseBurst(context, normalMix, 0.9, 660 + (index % 3) * 90, 1.35,
                0.075, 'bandpass', 0.03, position);
              noiseBurst(context, normalMix, 0.7, 295, 1.1, 0.05, 'lowpass', 0.03, position);
              if (index === 6) thump(context, normalMix!, context.currentTime, 0.30);
            }, 1400 * index);
          }
          break;
        }
      }
    },

    update(dt: number, state: AudioState) {
      if (!ctx || !normalMix || !running || paused) return;

      const lost = !!state.sanityLost;
      if (lost !== sanityLost) {
        sanityLost = lost;
        normalMix.gain.setTargetAtTime(environmentVolume * (lost ? 0.16 : 1), ctx.currentTime, 0.11);
        dangerMix?.gain.setTargetAtTime(entityVolume * (lost ? .16 : 1), ctx.currentTime, .11);
        footstepMix?.gain.setTargetAtTime(stepVolume * (lost ? 0.65 : 1), ctx.currentTime, 0.11);
        if (lost) danger?.reset();
      }
      const sanity = state.sanity ?? (lost ? 0 : 1);
      const chaseMix = state.chaseMix ?? (state.mode === 'chase' && !state.hidden ? 1 : 0);
      events?.setHum(sanity <= .5);
      events?.profile(sanity, chaseMix, state.listener?.yaw ?? 0, state.bacteriaChase);
      events?.setChase(!lost && chaseMix > .012);
      updateListener(ctx, state.listener);
      hum?.update(dt, state.lights, state.powered ?? false, state.stress);
      const lamp = state.lights?.find(light => light.distance < 8 && !light.walls);
      const lampKey = lamp ? `${lamp.x},${lamp.z}` : '';
      if (lamp && lampKey === lastLampKey && previousLampOutput - lamp.output > .25)
        noiseBurst(ctx, normalMix, .12, 2100, 2, .075, 'highpass', 0, lamp);
      lastLampKey = lampKey;
      previousLampOutput = lamp?.output ?? 1;

      if (pressureGain) {
        const target = state.stress * (state.mode === 'chase' ? 0.045 : 0.021);
        pressureGain.gain.value += (target - pressureGain.gain.value) * Math.min(1, dt * 2);
      }
      if (airGain) airGain.gain.value = 0.015 + 0.0035 * Math.sin(ctx.currentTime * 0.23);
      if (ventGain) ventGain.gain.value = 0.0038 + 0.0011 * Math.sin(ctx.currentTime * 0.11 + 1.2);

      footsteps?.update(dt, state.hidden ? 0 : state.speed, state.hidden ? 'idle' : (state.movement ?? 'idle'));
      danger?.update(dt, state.threat, state.mode === 'chase', state.exhausted ?? false, state.hidden ?? false);

      // 心跳由主循环的实际 BPM 唯一驱动，避免两套节拍同时播放。

      // 远处金属声：随机、安静、只用来撑空间感
      metalTimer -= dt;
      if (metalTimer <= 0) {
        metalTimer = 11 + Math.random() * 17;
        const angle = Math.random() * Math.PI * 2;
        const distance = 7 + Math.random() * 8;
        const position = state.listener ? {
          x: state.listener.x + Math.cos(angle) * distance,
          y: 1.15,
          z: state.listener.z + Math.sin(angle) * distance,
        } : undefined;
        noiseBurst(ctx, normalMix, 0.44, 1050 + Math.random() * 950, 5, 0.035, 'bandpass', Math.random() * 1.6 - 0.8, position);
        if (Math.random() > 0.55) {
          scheduleCue(() => {
            if (ctx && normalMix && !paused) noiseBurst(ctx, normalMix, 0.4, 820 + Math.random() * 820, 5, 0.012, 'highpass', 0, position);
          }, 260 + Math.random() * 380);
        }
      }
    },

    impact(kind) {
      if (!ctx || !normalMix || paused) return;
      footsteps?.reset();
      events?.setChase(false);
      if (entityVolume > 0 && events?.playExecution(kind)) {
        danger?.reset();
        return;
      }
      danger?.grab();
      const now = ctx.currentTime;
      const output = kind ? dangerMix ?? normalMix : normalMix;
      thump(ctx, output, now, 1.6);
      thump(ctx, output, now + 0.08, 1.2);
      noiseBurst(ctx, output, 0.42, 240, 0.9, 0.3, 'lowpass');
      noiseBurst(ctx, output, 0.18, 2400, 3.5, 0.12, 'highpass');
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelCues();
      events?.dispose();
      events = null;
      normalMix = null;
      footstepMix = null;
      dangerMix = null;
      running = false;
      footsteps?.dispose();
      footsteps = null;
      danger?.dispose();
      danger = null;
      hum?.dispose();
      hum = null;
      airGain = ventGain = pressureGain = null;
      master = null;
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
      ctx = null;
    },
  };
}
