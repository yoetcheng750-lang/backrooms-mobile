import { afterEach, expect, it, vi } from 'vitest';
import { createFootsteps } from './footsteps';

afterEach(() => vi.unstubAllGlobals());

it('首步立即排程，松开奔跑键后把正在播的短采样在 35 ms 内淡出', async () => {
  const sample = { duration: 0.165 } as AudioBuffer;
  const noise = { duration: 2 } as AudioBuffer;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0]))));

  const played: number[][] = [];
  const stopped: number[] = [];
  function connect() { return { connect }; }

  const device = {
    currentTime: 10,
    decodeAudioData: vi.fn(async () => sample),
    createBufferSource: () => ({
      buffer: null,
      start: (...values: number[]) => played.push(values),
      stop: (value: number) => stopped.push(value),
      connect,
    }),
    createGain: () => ({
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        cancelAndHoldAtTime: vi.fn(),
      },
      connect,
    }),
  };
  const steps = createFootsteps(device as unknown as AudioContext, {} as AudioNode, noise);
  await vi.waitFor(() => expect(device.decodeAudioData).toHaveBeenCalledTimes(4));

  steps.update(1 / 60, 5.4, 'run');
  expect(played).toEqual([[10, 0, 0.135]]);

  device.currentTime = 10.02;
  steps.update(1 / 60, 3.6, 'jog');
  expect(played).toHaveLength(1);
  expect(stopped[0]).toBeCloseTo(10.055, 6);

  steps.reset();
  steps.update(0.2, 0, 'idle');
  expect(played).toHaveLength(1);
  steps.dispose();
});
