import type { EntityKind } from '../logic/entity';

const FILES = {
  hum: 'sanity-hum.ogg',
  chase: 'chase-pressure.ogg',
  execution: 'bacteria-execution.ogg',
} as const;

export function createEventAudio(context: AudioContext, output: AudioNode) {
  const abort = new AbortController();
  const buffers: Partial<Record<keyof typeof FILES, AudioBuffer>> = {};
  let hum: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
  let execution: AudioBufferSourceNode | undefined;
  let fallback: AudioBuffer | undefined;

  for (const [role, name] of Object.entries(FILES) as [keyof typeof FILES, string][]) {
    void fetch(`${import.meta.env.BASE_URL}audio/event/${name}`, { signal: abort.signal })
      .then((res) => {
        if (!res.ok) throw new Error('Audio sample unavailable');
        return res.arrayBuffer();
      })
      .then((bytes) => context.decodeAudioData(bytes))
      .then((buffer) => {
        if (abort.signal.aborted) return;
        buffers[role] = buffer;
        if (role === 'hum' && hum && hum.source.buffer === fallback) {
          setHum(false);
          setHum(true);
        }
      })
      .catch(() => { /* Use the procedural game mix until recordings are available. */ });
  }

  function fallbackHum() {
    if (fallback) return fallback;
    fallback = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const samples = fallback.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) {
      const phase = 2 * Math.PI * i / samples.length;
      samples[i] = Math.tanh(Math.sin(phase * 120) +
        0.56 * Math.sin(phase * 360) + 0.34 * Math.sin(phase * 720)) * 0.65;
    }
    return fallback;
  }

  function setHum(active: boolean): void {
    if (active === !!hum) return;
    const now = context.currentTime;
    if (hum) {
      const { source, gain } = hum;
      hum = undefined;
      gain.gain.cancelAndHoldAtTime(now);
      gain.gain.linearRampToValueAtTime(0, now + 0.15);
      source.stop(now + 0.16);
      return;
    }
    const source = context.createBufferSource();
    source.buffer = buffers.hum ?? fallbackHum();
    source.loop = true;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + 0.32);
    source.connect(gain).connect(output);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start(now);
    hum = { source, gain };
  }

  return {
    setHum,
    chaseSample: () => buffers.chase,
    playExecution(kind?: EntityKind): boolean {
      if (kind !== 'bacteria' || !buffers.execution) return false;
      if (execution) return true;
      const source = context.createBufferSource();
      source.buffer = buffers.execution;
      source.connect(output);
      source.onended = () => { source.disconnect(); execution = undefined; };
      execution = source;
      source.start();
      return true;
    },
    dispose() {
      abort.abort();
      setHum(false);
      execution?.stop();
    },
  };
}
