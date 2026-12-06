export const GROWL_RANGE_METERS = 15;
const GROWL_REARM_METERS = 17;
const GROWL_REPEAT_SECONDS = 8;
const CHASE_ROAR_INTERVAL = 2.2;

export interface ThreatPosition {
  readonly distance: number;
  readonly pan: number;
  readonly walls: number;
}

export interface GrowlClock {
  near: boolean;
  remaining: number;
}

export function advanceGrowl(clock: GrowlClock, distance: number, dt: number): boolean {
  if (distance >= GROWL_REARM_METERS) {
    clock.near = false;
    clock.remaining = 0;
    return false;
  }
  clock.remaining = Math.max(0, clock.remaining - dt);
  if (distance > GROWL_RANGE_METERS || (clock.near && clock.remaining > 0)) return false;
  clock.near = true;
  clock.remaining = GROWL_REPEAT_SECONDS;
  return true;
}

function chaseBuffer(ctx: AudioContext): AudioBuffer {
  const seconds = 6;
  const buffer = ctx.createBuffer(1, seconds * ctx.sampleRate, ctx.sampleRate);
  const pcm = buffer.getChannelData(0);
  const tau = 2 * Math.PI;
  for (let i = 0; i < pcm.length; i += 1) {
    const t = i / ctx.sampleRate;
    const air = 0.5 - 0.5 * Math.cos(tau * t / seconds);
    const contour = 0.48 + 0.24 * Math.sin(tau * t * 2 / seconds) + Math.sin(tau * t * 5 / seconds) * 0.11;
    const rumble = Math.sin(tau * t * 62 + Math.sin(tau * t * 5) * 1.35) * 0.56 +
      Math.sin(tau * t * 113 + Math.sin(tau * t * 7) * 1.4) * 0.29 +
      Math.sin(tau * t * 188) * 0.12;
    const harmonics = Math.sin(tau * t * 242) * 0.11 + Math.sin(tau * t * 362 + Math.sin(tau * t * 11)) * 0.07;
    pcm[i] = (rumble + harmonics) * contour * (0.34 + air * 0.66);
  }
  return buffer;
}

interface Voice {
  source: AudioBufferSourceNode;
  envelope: GainNode;
  end: number;
}

interface GrowlSample {
  buffer: AudioBuffer;
  offset: number;
  gain: number;
}

function analyzeGrowl(buffer: AudioBuffer): GrowlSample {
  const pcm = buffer.getChannelData(0);
  const interval = Math.max(1, Math.floor(buffer.sampleRate * 0.012));
  let start = 0;
  for (let i = 0; i < Math.min(pcm.length - interval, buffer.sampleRate * 0.8); i += interval) {
    let energy = 0;
    for (let j = i; j < i + interval; j += 1) energy += pcm[j]! ** 2;
    if (energy / interval > 0.00019) { start = Math.max(0, i - interval); break; }
  }
  const end = Math.min(pcm.length, start + Math.floor(1.65 * buffer.sampleRate));
  let sum = 0;
  for (let i = start; i < end; i += 1) sum += pcm[i]! ** 2;
  const rms = Math.sqrt(sum / Math.max(1, end - start));
  return { buffer, offset: start / buffer.sampleRate, gain: Math.min(2, Math.max(0.55, 0.18 / Math.max(0.01, rms))) };
}

/** Mix one spatial growl, a low seamless chase bed and a close, quiet breathing layer. */
export function createDangerAudio(ctx: AudioContext, output: AudioNode, noise: AudioBuffer) {
  const abort = new AbortController();
  const growls: GrowlSample[] = [];
  let sample = 0;
  let growl: Voice | undefined;
  let breath: Voice | undefined;
  let bed: AudioBufferSourceNode | undefined;
  let bedBuffer: AudioBuffer | undefined;
  let bedGain: GainNode | undefined;
  let bedLevel = 0;
  let wasChasing = false;
  let chaseTimer = 0;
  let breathing = false;
  let breathIn = true;
  let breathTimer = 0;
  const clock: GrowlClock = { near: false, remaining: 0 };

  for (let index = 1; index <= 4; index += 1) {
    void fetch(`${import.meta.env.BASE_URL}audio/entity/growl-${index}.ogg`, { signal: abort.signal })
      .then((response) => {
        if (!response.ok) throw new Error('嘶吼音频未找到');
        return response.arrayBuffer();
      })
      .then((bytes) => ctx.decodeAudioData(bytes))
      .then((buffer) => { if (!abort.signal.aborted) growls.push(analyzeGrowl(buffer)); })
      .catch(() => { /* A quiet synthesized growl covers missing samples and autoplay startup. */ });
  }

  function release(voice?: Voice): void {
    if (!voice || voice.end <= ctx.currentTime) return;
    const now = ctx.currentTime;
    const end = Math.min(now + 0.045, voice.end);
    voice.envelope.gain.cancelAndHoldAtTime(now);
    voice.envelope.gain.linearRampToValueAtTime(0, end);
    voice.source.stop(end);
  }

  function voice(buffer: AudioBuffer, duration: number, peak: number, frequency: number, pan: number,
    attack: number, type: BiquadFilterType, offset = 0): Voice {
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = 0.78;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(peak, now + Math.min(attack, duration * 0.35));
    gain.gain.linearRampToValueAtTime(peak * 0.78, now + duration * 0.68);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    source.connect(filter).connect(gain);
    if (Math.abs(pan) > 0.01) {
      const stereo = ctx.createStereoPanner();
      stereo.pan.value = Math.max(-1, Math.min(1, pan));
      gain.connect(stereo).connect(output);
    } else gain.connect(output);
    source.start(now, offset, duration);
    return { source, envelope: gain, end: now + duration };
  }

  function playGrowl(threat: ThreatPosition, chasing: boolean, grabbing = false): void {
    release(growl);
    const clip = growls.length ? growls[sample++ % growls.length] : undefined;
    const buffer = clip?.buffer ?? (bedBuffer ??= chaseBuffer(ctx));
    const offset = clip?.offset ?? 0.74;
    const wallGain = Math.max(chasing ? 0.38 : 0.13, 0.67 ** threat.walls);
    const distance = grabbing ? 0 : threat.distance;
    const level = (grabbing ? 0.49 : chasing ? 0.48 : 0.31) * wallGain / (1 + distance * (chasing ? 0.026 : 0.052));
    const duration = Math.min(chasing ? 2.05 : 1.72, buffer.duration - offset);
    const cutoff = threat.walls ? (chasing ? 1100 : 720) : 3650;
    if (duration > 0.05) growl = voice(buffer, duration, Math.min(0.76, level * (clip?.gain ?? 1.3)),
      cutoff, threat.pan * 0.73, 0.024, 'lowpass', offset);
  }

  function updateBed(chasing: boolean, threat?: ThreatPosition): void {
    if (chasing && !bed) {
      bedBuffer ??= chaseBuffer(ctx);
      bed = ctx.createBufferSource();
      bed.buffer = bedBuffer;
      bed.loop = true;
      bedGain = ctx.createGain();
      bedGain.gain.value = 0;
      bed.connect(bedGain).connect(output);
      bed.start();
    }
    const proximity = Math.max(0, 1 - (threat?.distance ?? 15) / 24);
    const target = chasing ? 0.068 + 0.065 * proximity * 0.79 ** (threat?.walls ?? 0) : 0;
    if (bedGain && Math.abs(target - bedLevel) > 0.003) {
      bedLevel = target;
      bedGain.gain.setTargetAtTime(target, ctx.currentTime, 0.11);
    }
  }

  function reset(): void {
    release(growl);
    release(breath);
    growl = breath = undefined;
    updateBed(false);
    wasChasing = false;
    chaseTimer = 0;
    breathing = false;
    breathTimer = 0;
    clock.near = false;
    clock.remaining = 0;
  }

  return {
    update(dt: number, threat: ThreatPosition | undefined, chasing: boolean, exhausted: boolean) {
      const crossed = advanceGrowl(clock, threat?.distance ?? Infinity, dt);
      chaseTimer -= dt;
      if (threat && chasing && (!wasChasing || chaseTimer <= 0)) {
        playGrowl(threat, true);
        chaseTimer = CHASE_ROAR_INTERVAL + Math.min(0.7, threat.distance * 0.028);
      } else if (threat && !chasing && crossed) {
        playGrowl(threat, false);
      }
      if (growl && growl.end <= ctx.currentTime) growl = undefined;
      updateBed(chasing, threat);
      wasChasing = chasing;

      if (!exhausted) {
        if (breathing) release(breath);
        breathing = false;
        breathIn = true;
        return;
      }
      if (!breathing) {
        breathing = true;
        breathTimer = 0;
      }
      breathTimer -= dt;
      if (breathTimer > 0) return;
      breath = voice(noise, breathIn ? 0.4 : 0.55, chasing ? 0.032 : 0.045,
        breathIn ? 940 : 530, 0, breathIn ? 0.13 : 0.09, 'bandpass', Math.random() * 0.6);
      breathTimer = breathIn ? 0.49 : 0.86;
      breathIn = !breathIn;
    },
    grab() {
      release(breath);
      breath = undefined;
      updateBed(false);
      playGrowl({ distance: 0, pan: 0, walls: 0 }, true, true);
    },
    reset,
    dispose() {
      abort.abort();
      reset();
      bed?.stop(ctx.currentTime);
    },
  };
}
