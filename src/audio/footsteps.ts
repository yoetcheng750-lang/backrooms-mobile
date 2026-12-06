import type { MoveMode } from '../logic/player';

const STEP_SOURCES = [1, 2, 3, 4].map((index) => `audio/step/carpet-${index}.ogg`);
const FADE_ON_STOP = 0.035;

type Gait = 'walk' | 'run' | 'crouch';
const GAITS = {
  walk: { stride: 1.55, duration: 0.165, gain: 0.27 },
  run: { stride: 1.75, duration: 0.135, gain: 0.48 },
  crouch: { stride: 1.2, duration: 0.145, gain: 0.15 },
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
    gain.cancelAndHoldAtTime(now);
    gain.linearRampToValueAtTime(0, end);
    source.stop(end);
  }

  function play(kind: Gait, speed: number): void {
    release();
    const spec = GAITS[kind];
    const sample = samples.length ? samples[nextSample++ % samples.length] : undefined;
    const source = ctx.createBufferSource();
    source.buffer = sample?.buffer ?? noise;
    const offset = sample?.offset ?? Math.random() * 0.8;
    const duration = Math.min(spec.duration, source.buffer.duration - offset);
    if (!(duration > 0.01)) return;

    const gain = ctx.createGain();
    let filterNode: BiquadFilterNode | undefined;
    const now = ctx.currentTime;
    const level = spec.gain * Math.min(1, 0.48 + speed * 0.15);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(sample ? level : level * 0.18, now + 0.004);
    gain.gain.setValueAtTime(sample ? level : level * 0.18, now + duration * 0.44);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    if (sample) source.connect(gain);
    else {
      filterNode = ctx.createBiquadFilter();
      filterNode.type = 'bandpass';
      filterNode.frequency.value = 185;
      filterNode.Q.value = 1.2;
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
    update(dt: number, speed: number, mode: MoveMode) {
      if (mode === 'idle' || speed <= 0.32) {
        if (gait !== null) reset();
        return;
      }
      const next: Gait = mode === 'run' || mode === 'crouch' ? mode : 'walk';
      if (next !== gait) {
        const wasRunning = gait === 'run';
        gait = next;
        distance = 0;
        if (wasRunning) release();
        else play(next, speed);
        return;
      }
      const stride = GAITS[next].stride;
      distance += speed * dt;
      if (distance >= stride) {
        distance %= stride;
        play(next, speed);
      }
    },
    reset,
    dispose() {
      reset();
      loading.abort();
    },
  };
}
