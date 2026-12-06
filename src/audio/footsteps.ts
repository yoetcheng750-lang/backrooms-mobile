import { holdAudioParam } from './automation';
import type { Surface } from '../logic/exploration';
import type { MoveMode } from '../logic/player';

const STEP_SOURCES = [1, 2, 3, 4].map((index) => `${import.meta.env.BASE_URL}audio/step/carpet-${index}.ogg`);
const FADE_ON_STOP = 0.035;

type Gait = 'walk' | 'jog' | 'run' | 'crouch';
const GAITS = {
  walk: { stride: 1.55, duration: 0.165, gain: 0.66 },
  jog: { stride: 1.6, duration: 0.165, gain: 0.82 },
  run: { stride: 1.75, duration: 0.135, gain: 1.0 },
  crouch: { stride: 1.2, duration: 0.145, gain: 0.38 },
} satisfies Record<Gait, { stride: number; duration: number; gain: number }>;

interface Sample {
  buffer: AudioBuffer;
  offset: number;
}

interface ActiveStep {
  source: AudioBufferSourceNode;
  gain: AudioParam;
  endsAt: number;
}

function onset(buffer: AudioBuffer): number {
  if (buffer.duration <= 0.22) return 0;
  const samples = buffer.getChannelData(0);
  // Also accept untrimmed clips in older project copies.
  const limit = Math.min(samples.length, Math.floor(buffer.sampleRate * 0.5));
  for (let index = 0; index < limit; index += 1) {
    if (Math.abs(samples[index]!) >= 0.045) return Math.max(0, index / buffer.sampleRate - 0.004);
  }
  return 0;
}

export function createFootsteps(ctx: AudioContext, output: AudioNode, noise: AudioBuffer) {
  const loading = new AbortController();
  const samples: Sample[] = [];
  let nextSample = 0;
  let active: ActiveStep | null = null;
  let gait: Gait | null = null;
  let distance = 0;

  for (const path of STEP_SOURCES) {
    void fetch(path, { signal: loading.signal })
      .then((response) => {
        if (!response.ok) throw new Error('脚步采样不可用');
        return response.arrayBuffer();
      })
      .then((audio) => ctx.decodeAudioData(audio))
      .then((buffer) => {
        if (!loading.signal.aborted) samples.push({ buffer, offset: onset(buffer) });
      })
      .catch(() => { /* Keep the immediate synthetic fallback when a pack is unavailable. */ });
  }

  function release(): void {
    if (!active) return;
    const { source, gain, endsAt } = active;
    active = null;
    const now = ctx.currentTime;
    if (now >= endsAt) return;
    const end = Math.min(endsAt, now + FADE_ON_STOP);
    holdAudioParam(gain, now);
    gain.linearRampToValueAtTime(0, end);
    source.stop(end);
  }

  function play(kind: Gait, speed: number, surface: Surface): void {
    release();
    const spec = GAITS[kind];
    const sample = surface === 'carpet' && samples.length ? samples[nextSample++ % samples.length] : undefined;
    const source = ctx.createBufferSource();
    source.buffer = sample?.buffer ?? noise;
    const offset = sample?.offset ?? Math.random() * Math.max(0, noise.duration - spec.duration);
    const duration = Math.min(spec.duration, source.buffer.duration - offset);
    if (!(duration > 0.01)) return;

    const gain = ctx.createGain();
    let filterNode: BiquadFilterNode | undefined;
    const now = ctx.currentTime;
    const level = spec.gain * Math.min(1, 0.48 + speed * 0.15);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(sample ? level : level * 0.65, now + 0.004);
    gain.gain.setValueAtTime(sample ? level : level * 0.65, now + duration * 0.44);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    if (sample) source.connect(gain);
    else {
      filterNode = ctx.createBiquadFilter();
      filterNode.type = 'bandpass';
      filterNode.frequency.value = { carpet: 340, concrete: 720, metal: 1800, water: 1250 }[surface];
      filterNode.Q.value = surface === 'metal' ? 4 : surface === 'water' ? .7 : 1.2;
      source.connect(filterNode).connect(gain);
    }
    gain.connect(output);
    source.onended = () => {
      source.disconnect();
      filterNode?.disconnect();
      gain.disconnect();
    };
    active = { source, gain: gain.gain, endsAt: now + duration };
    source.start(now, offset, duration);
  }

  function reset(): void {
    release();
    gait = null;
    distance = 0;
  }

  return {
    update(dt: number, speed: number, mode: MoveMode, surface: Surface = 'carpet') {
      if (mode === 'idle' || speed <= 0.32) {
        if (gait !== null) reset();
        return;
      }
      const next: Gait = mode;
      if (next !== gait) {
        const wasRunning = gait === 'run';
        gait = next;
        distance = 0;
        if (wasRunning) release();
        else play(next, speed, surface);
        return;
      }
      const stride = GAITS[next].stride;
      distance += speed * dt;
      if (distance >= stride) {
        distance %= stride;
        play(next, speed, surface);
      }
    },
    reset,
    dispose() {
      reset();
      loading.abort();
    },
  };
}
