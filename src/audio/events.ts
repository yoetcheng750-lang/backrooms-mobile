import type { EntityKind } from '../logic/entity';

const FILES = {
  hum: 'sanity-hum.ogg',
  chase: 'chase-signal.ogg',
  execution: 'bacteria-execution.ogg',
} as const;
type LoopRole = 'hum' | 'chase';
interface Loop {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export function createEventAudio(context: AudioContext, output: AudioNode) {
  const abort = new AbortController();
  const buffers: Partial<Record<keyof typeof FILES, AudioBuffer>> = {};
  const wanted: Record<LoopRole, boolean> = { hum: false, chase: false };
  const loops: Partial<Record<LoopRole, Loop>> = {};
  let execution: AudioBufferSourceNode | undefined;
  let fallback: AudioBuffer | undefined;

  async function load(name: string): Promise<AudioBuffer> {
    const response = await fetch(`${import.meta.env.BASE_URL}audio/event/${name}`, { signal: abort.signal });
    if (!response.ok) throw new Error('Audio sample unavailable');
    return context.decodeAudioData(await response.arrayBuffer());
  }

  for (const [role, name] of Object.entries(FILES) as [keyof typeof FILES, string][]) {
    void load(name).catch((error) => {
      if (role === 'chase' && !abort.signal.aborted) return load('chase-pressure.ogg');
      throw error;
    }).then((buffer) => {
      if (abort.signal.aborted) return;
      buffers[role] = buffer;
      if (role === 'execution' || !wanted[role]) return;
      if (role === 'hum') stopLoop(role);
      startLoop(role);
    }).catch(() => { /* Missing event audio does not interrupt the game. */ });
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

  function startLoop(role: LoopRole): void {
    if (loops[role]) return;
    const buffer = buffers[role] ?? (role === 'hum' ? fallbackHum() : undefined);
    if (!buffer) return;
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(role === 'hum' ? 1 : 0.84, now + (role === 'hum' ? 0.32 : 0.06));
    source.connect(gain).connect(output);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start(now);
    loops[role] = { source, gain };
  }

  function stopLoop(role: LoopRole): void {
    const loop = loops[role];
    if (!loop) return;
    delete loops[role];
    const now = context.currentTime;
    const end = now + (role === 'chase' ? 0.18 : 0.15);
    loop.gain.gain.cancelAndHoldAtTime(now);
    loop.gain.gain.linearRampToValueAtTime(0, end);
    loop.source.stop(end + 0.01);
  }

  function setLoop(role: LoopRole, active: boolean): void {
    if (active === wanted[role]) return;
    wanted[role] = active;
    if (active) startLoop(role);
    else stopLoop(role);
  }

  return {
    setHum: (active: boolean) => setLoop('hum', active),
    setChase: (active: boolean) => setLoop('chase', active),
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
      setLoop('hum', false);
      setLoop('chase', false);
      execution?.stop();
    },
  };
}
