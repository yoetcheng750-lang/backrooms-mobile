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

it('采样无法加载时仍有脚步，旧 WebView 不支持 cancelAndHoldAtTime 时可安全停止', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  const start = vi.fn();
  const stop = vi.fn();
  const cancelScheduledValues = vi.fn();
  const linearRampToValueAtTime = vi.fn();
  const connect = () => ({ connect });
  const device = {
    currentTime: 10,
    createBufferSource: () => ({ buffer: null, start, stop, connect }),
    createBiquadFilter: () => ({ type: '', frequency: { value: 0 }, Q: { value: 0 }, connect }),
    createGain: () => ({ gain: { value: 0.2, cancelScheduledValues,
      setValueAtTime: vi.fn(), linearRampToValueAtTime }, connect }),
  };
  const steps = createFootsteps(device as unknown as AudioContext, {} as AudioNode, { duration: 2 } as AudioBuffer);
  steps.update(0.016, 3.6, 'jog');
  expect(start).toHaveBeenCalledOnce();
  expect(linearRampToValueAtTime.mock.calls[0]?.[0]).toBeGreaterThan(0.4);
  device.currentTime = 10.02;
  steps.update(0.016, 0, 'idle');
  expect(cancelScheduledValues).toHaveBeenCalledWith(10.02);
  expect(stop).toHaveBeenCalledOnce();
  steps.dispose();
});
