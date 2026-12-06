export const GROWL_RANGE_METERS = 15;
const GROWL_REARM_METERS = 17;
const GROWL_REPEAT_SECONDS = 8;
const CHASE_ROAR_INTERVAL = 2.2;

export interface ThreatPosition {
  readonly distance: number;
  /** 旧版立体声回退值；存在世界坐标时优先使用 HRTF。 */
  readonly pan: number;
  readonly walls: number;
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly behind?: boolean;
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
      Math.sin(tau * t * 113 + Math.sin(tau * t * 7) * 1.4) * 0.29 + Math.sin(tau * t * 188) * 0.12;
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

function setPannerPosition(panner: PannerNode, threat: ThreatPosition): void {
  const now = panner.context.currentTime;
  const set = (param: AudioParam | undefined, value: number) => {
    if (param) param.setTargetAtTime(value, now, 0.035);
  };
  set(panner.positionX, threat.x ?? 0);
  set(panner.positionY, threat.y ?? 1.2);
  set(panner.positionZ, threat.z ?? 0);
  if (!panner.positionX && typeof panner.setPosition === 'function') {
    panner.setPosition(threat.x ?? 0, threat.y ?? 1.2, threat.z ?? 0);
  }
}

/** Spatial growls, chase bed, periodic locator sounds and player breathing. */
export function createDangerAudio(ctx: AudioContext, output: AudioNode, noise: AudioBuffer, chaseSample?: () => AudioBuffer | undefined) {
  const abort = new AbortController();
  const growls: GrowlSample[] = [];
  let sample = 0;
  let growl: Voice | undefined;
  let locator: Voice | undefined;
  let breath: Voice | undefined;
  let bed: AudioBufferSourceNode | undefined;
  let bedBuffer: AudioBuffer | undefined;
  let bedGain: GainNode | undefined;
  let bedFilter: BiquadFilterNode | undefined;
  let bedPanner: PannerNode | undefined;
  let bedStereo: StereoPannerNode | undefined;
  let bedLevel = 0;
  let wasChasing = false;
  let chaseTimer = 0;
  let locatorTimer = 0;
  let entityStepTimer = 0;
  let entityStepPhase = false;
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
      .catch(() => { /* 缺失采样时使用程序合成声兜底。 */ });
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
    attack: number, type: BiquadFilterType, offset = 0, threat?: ThreatPosition): Voice {
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = 0.78;
    const gain = ctx.createGain();
    let spatialNode: AudioNode | undefined;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(peak, now + Math.min(attack, duration * 0.35));
    gain.gain.linearRampToValueAtTime(peak * 0.78, now + duration * 0.68);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    source.connect(filter).connect(gain);
    if (threat && Number.isFinite(threat.x) && Number.isFinite(threat.z) && typeof ctx.createPanner === 'function') {
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 4;
      panner.maxDistance = 45;
      panner.rolloffFactor = 0.32;
      panner.coneInnerAngle = 360;
      panner.coneOuterAngle = 360;
      setPannerPosition(panner, threat);
      spatialNode = panner;
      gain.connect(panner).connect(output);
    } else if (Math.abs(pan) > 0.01 && typeof ctx.createStereoPanner === 'function') {
      const stereo = ctx.createStereoPanner();
      stereo.pan.value = Math.max(-1, Math.min(1, pan));
      spatialNode = stereo;
      gain.connect(stereo).connect(output);
    } else gain.connect(output);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
      spatialNode?.disconnect();
    };
    source.start(now, offset, duration);
    return { source, envelope: gain, end: now + duration };
  }

  function playGrowl(threat: ThreatPosition, chasing: boolean, grabbing = false): void {
    release(growl);
    const clip = growls.length ? growls[sample++ % growls.length] : undefined;
    const buffer = clip?.buffer ?? (bedBuffer ??= chaseBuffer(ctx));
    const offset = clip?.offset ?? 0.74;
    const wallGain = Math.max(chasing ? 0.48 : 0.13, 0.69 ** threat.walls);
    const distance = grabbing ? 0 : threat.distance;
    const level = (grabbing ? 0.56 : chasing ? 0.62 : 0.31) * wallGain / (1 + distance * (chasing ? 0.022 : 0.052));
    const duration = Math.min(chasing ? 2.05 : 1.72, buffer.duration - offset);
    const baseCutoff = threat.walls ? (chasing ? 1250 : 720) : 3650;
    const cutoff = threat.behind ? Math.min(baseCutoff, 1450) : baseCutoff;
    if (duration > 0.05) growl = voice(buffer, duration, Math.min(0.82, level * (clip?.gain ?? 1.3)),
      cutoff, threat.pan * 0.73, 0.024, 'lowpass', offset, threat);
  }

  function playEntityFootstep(threat: ThreatPosition, peak: number): void {
    const now = ctx.currentTime;
    const duration = 0.17;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = threat.behind ? 165 : 285;
    filter.Q.value = 0.82;
    const oscillator = ctx.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(entityStepPhase ? 68 : 58, now);
    oscillator.frequency.exponentialRampToValueAtTime(entityStepPhase ? 41 : 36, now + duration);
    entityStepPhase = !entityStepPhase;
    const mix = ctx.createGain();
    mix.gain.value = 0.42;
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), now + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter).connect(mix);
    oscillator.connect(mix);

    let spatial: AudioNode | undefined;
    if (typeof ctx.createPanner === 'function' && Number.isFinite(threat.x) && Number.isFinite(threat.z)) {
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 3.5;
      panner.maxDistance = 40;
      panner.rolloffFactor = 0.42;
      setPannerPosition(panner, threat);
      spatial = panner;
      envelope.connect(panner).connect(output);
    } else if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, threat.pan));
      spatial = panner;
      envelope.connect(panner).connect(output);
    } else envelope.connect(output);
    mix.connect(envelope);

    let ended = 0;
    const cleanup = () => {
      ended += 1;
      if (ended < 2) return;
      source.disconnect();
      oscillator.disconnect();
      filter.disconnect();
      mix.disconnect();
      envelope.disconnect();
      spatial?.disconnect();
    };
    source.onended = cleanup;
    oscillator.onended = cleanup;
    const offset = Math.random() * Math.max(0, noise.duration - duration);
    source.start(now, offset, duration);
    source.stop(now + duration + 0.01);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.01);
  }

  function updateBed(chasing: boolean, threat?: ThreatPosition): void {
    if (chasing && !bed) {
      bedBuffer ??= chaseBuffer(ctx);
      bed = ctx.createBufferSource();
      bed.buffer = chaseSample?.() ?? bedBuffer;
      bed.loop = true;
      bedGain = ctx.createGain();
      bedGain.gain.value = 0;
      bedFilter = ctx.createBiquadFilter();
      bedFilter.type = 'lowpass';
      bedFilter.frequency.value = 4200;
      if (threat && Number.isFinite(threat.x) && Number.isFinite(threat.z) && typeof ctx.createPanner === 'function') {
        bedPanner = ctx.createPanner();
        bedPanner.panningModel = 'HRTF';
        bedPanner.distanceModel = 'inverse';
        bedPanner.refDistance = 4;
        bedPanner.maxDistance = 45;
        bedPanner.rolloffFactor = 0.32;
        bedGain.connect(bedPanner).connect(output);
      } else if (typeof ctx.createStereoPanner === 'function') {
        bedStereo = ctx.createStereoPanner();
        bedGain.connect(bedStereo).connect(output);
      } else bedGain.connect(output);
      bed.connect(bedFilter).connect(bedGain);
      bed.start();
    }
    if (bedPanner && threat && Number.isFinite(threat.x) && Number.isFinite(threat.z)) setPannerPosition(bedPanner, threat);
    if (bedStereo && threat) bedStereo.pan.setTargetAtTime(threat.pan, ctx.currentTime, 0.08);
    if (bedFilter && threat) bedFilter.frequency.setTargetAtTime(threat.behind ? 1350 : 4200, ctx.currentTime, 0.12);
    const proximity = Math.max(0, 1 - (threat?.distance ?? 15) / 24);
    const target = chasing ? (0.105 + 0.085 * proximity) * 0.78 ** (threat?.walls ?? 0) : 0;
    if (bedGain && Math.abs(target - bedLevel) > 0.002) {
      bedLevel = target;
      bedGain.gain.setTargetAtTime(target, ctx.currentTime, 0.11);
    }
  }

  function reset(): void {
    release(growl);
    release(locator);
    release(breath);
    growl = locator = breath = undefined;
    updateBed(false);
    wasChasing = false;
    chaseTimer = 0;
    locatorTimer = 0;
    entityStepTimer = 0;
    entityStepPhase = false;
    breathing = false;
    breathTimer = 0;
    clock.near = false;
    clock.remaining = 0;
  }

  return {
    update(dt: number, threat: ThreatPosition | undefined, chasing: boolean, exhausted: boolean, hidden = false) {
      const crossed = advanceGrowl(clock, threat?.distance ?? Infinity, dt);
      chaseTimer -= dt;
      if (threat && chasing && (!wasChasing || chaseTimer <= 0)) {
        playGrowl(threat, true);
        chaseTimer = CHASE_ROAR_INTERVAL + Math.min(0.7, threat.distance * 0.028);
      } else if (threat && !chasing && crossed) {
        playGrowl(threat, false);
      }
      if (growl && growl.end <= ctx.currentTime) growl = undefined;
      if (locator && locator.end <= ctx.currentTime) locator = undefined;
      updateBed(chasing, threat);
      wasChasing = chasing;

      // 25 米内每隔一段时间给一个低声实体声源，始终可通过耳机定位。
      if (threat && threat.distance <= 25 && Number.isFinite(threat.x) && Number.isFinite(threat.z)) {
        locatorTimer -= dt;
        if (locatorTimer <= 0 && (!locator || locator.end <= ctx.currentTime)) {
          const attenuation = 1 / (1 + threat.distance * 0.095);
          const walls = 0.72 ** threat.walls;
          locator = voice(noise, 0.32, 0.052 * attenuation * walls, threat.behind ? 460 : 880, 0, 0.035, 'lowpass',
            Math.random() * 0.55, threat);
          locatorTimer = 0.9 + threat.distance * 0.045;
        }
      } else {
        locatorTimer = 0;
      }

      // 追逐时加入实体自身的重脚步；与低吼共用同一世界坐标和 HRTF 定位。
      if (threat && chasing && threat.distance <= 25 && Number.isFinite(threat.x) && Number.isFinite(threat.z)) {
        entityStepTimer -= dt;
        if (entityStepTimer <= 0) {
          const distanceGain = 1 / (1 + threat.distance * 0.052);
          const wallGain = 0.72 ** threat.walls;
          playEntityFootstep(threat, 0.17 * distanceGain * wallGain);
          entityStepTimer = 0.43 + Math.min(0.13, threat.distance * 0.004);
        }
      } else {
        entityStepTimer = 0;
      }

      const shouldBreathe = exhausted || hidden;
      if (!shouldBreathe) {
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
      breath = voice(noise, hidden ? 0.34 : (breathIn ? 0.4 : 0.55), hidden ? 0.018 : (chasing ? 0.038 : 0.045),
        breathIn ? 940 : 530, 0, breathIn ? 0.13 : 0.09, 'bandpass', Math.random() * 0.6);
      breathTimer = hidden ? (breathIn ? 0.82 : 1.2) : (breathIn ? 0.49 : 0.86);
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
