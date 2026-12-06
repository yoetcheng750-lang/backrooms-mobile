import { afterEach, expect, it, vi } from 'vitest';
import { advanceGrowl, createDangerAudio } from './danger';

afterEach(() => vi.unstubAllGlobals());

it('进入 15 米即触发嘶吼，在边缘来回也不会每帧重播', () => {
  const clock = { near: false, remaining: 0 };
  expect(advanceGrowl(clock, 15.01, 0.016)).toBe(false);
  expect(advanceGrowl(clock, 15, 0.016)).toBe(true);
  expect(advanceGrowl(clock, 15.2, 0.1)).toBe(false);
  expect(advanceGrowl(clock, 14.8, 0.1)).toBe(false);
  expect(advanceGrowl(clock, 14.8, 8)).toBe(true);
  expect(advanceGrowl(clock, 17, 0.016)).toBe(false);
  expect(advanceGrowl(clock, 15, 0.016)).toBe(true);
});

function audioProbe() {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  const started: number[][] = [];
  const stopped: number[] = [];
  const peaks: number[] = [];
  const panners: Array<Record<string, unknown>> = [];
  function connect() { return { connect }; }

  const device = {
    currentTime: 10,
    sampleRate: 8000,
    createBuffer: (_channels: number, frames: number, rate: number) => {
      const pcm = new Float32Array(frames);
      return { duration: frames / rate, getChannelData: () => pcm };
    },
    createOscillator: () => ({
      type: 'sine',
      frequency: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect, start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(),
    }),
    createPanner: () => {
      const panner = {
        context: null as unknown, panningModel: '', distanceModel: '', refDistance: 0, maxDistance: 0, rolloffFactor: 0,
        coneInnerAngle: 0, coneOuterAngle: 0,
        positionX: { setTargetAtTime: vi.fn() },
        positionY: { setTargetAtTime: vi.fn() },
        positionZ: { setTargetAtTime: vi.fn() },
        connect,
      };
      panner.context = device;
      panners.push(panner);
      return panner;
    },
    createBufferSource: () => ({
      buffer: null,
      start: (...values: number[]) => started.push(values),
      stop: (value: number) => stopped.push(value),
      connect,
    }),
    // 新增的底噪带通滤波需要可调频率与 Q；补 AudioParam 桩，否则 setTargetAtTime 不存在。
    createBiquadFilter: () => ({
      type: 'lowpass',
      frequency: { value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
      Q: { value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() },
      connect,
    }),
    createGain: () => ({
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: (value: number) => peaks.push(value),
        exponentialRampToValueAtTime: vi.fn(),
        cancelAndHoldAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      connect,
    }),
  };
  const noise = { duration: 2 } as AudioBuffer;
  const audio = createDangerAudio(device as unknown as AudioContext, {} as AudioNode, noise);
  return { device, audio, started, stopped, peaks, panners };
}

it('体力耗尽后轻声吸气换气，暂停时停止当前声音', () => {
  const { device, audio, started, stopped, peaks } = audioProbe();
  audio.update(0.016, undefined, false, false);
  expect(started).toHaveLength(0);
  audio.update(0.016, undefined, false, true);
  device.currentTime += 0.5;
  audio.update(0.5, undefined, false, true);
  expect(started.map((args) => args[2])).toEqual([0.4, 0.55]);
  expect(Math.max(...peaks)).toBeLessThan(0.05);
  audio.reset();
  expect(stopped).toEqual([10.545]);
  audio.dispose();
});

it('超过 15 米进入追逐也立即吼，间隔后再播且只启动一个循环', () => {
  const { device, audio, started } = audioProbe();
  const threat = { distance: 19, walls: 0, pan: 0 };
  audio.update(0.016, threat, false, false);
  expect(started).toHaveLength(0);
  audio.update(0.016, threat, true, false);
  expect(started.map((args) => args.length)).toEqual([3, 0]);
  device.currentTime += 1;
  audio.update(1, threat, true, false);
  expect(started).toHaveLength(2);
  device.currentTime += 2;
  audio.update(2, threat, true, false);
  audio.grab();
  expect(started.map((args) => args.length)).toEqual([3, 0, 3, 3]);
  audio.dispose();
});


it('实体低吼、追逐底噪和定位声使用 HRTF 三维声源', () => {
  const { audio, panners } = audioProbe();
  const threat = { distance: 8, walls: 1, pan: 0.2, x: 12, y: 1.22, z: 27, behind: true };
  audio.update(0.016, threat, true, false);
  expect(panners.length).toBeGreaterThanOrEqual(4);
  for (const panner of panners) expect(panner.panningModel).toBe('HRTF');
  expect((panners[0]!.positionX as { setTargetAtTime: ReturnType<typeof vi.fn> }).setTargetAtTime)
    .toHaveBeenCalledWith(12, 10, 0.035);
  audio.dispose();
});
