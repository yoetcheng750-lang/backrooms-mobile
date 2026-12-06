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

it('体力耗尽后轻声吸气换气，暂停时停止当前声音', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  const started: number[][] = [];
  const stopped: number[] = [];
  const peaks: number[] = [];
  function connect() { return { connect }; }

  const device = {
    currentTime: 10,
    createBufferSource: () => ({
      buffer: null,
      start: (...values: number[]) => started.push(values),
      stop: (value: number) => stopped.push(value),
      connect,
    }),
    createBiquadFilter: () => ({ frequency: { value: 0 }, Q: { value: 0 }, connect }),
    createGain: () => ({
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: (value: number) => peaks.push(value),
        cancelAndHoldAtTime: vi.fn(),
      },
      connect,
    }),
  };
  const noise = { duration: 2 } as AudioBuffer;
  const audio = createDangerAudio(device as unknown as AudioContext, {} as AudioNode, noise);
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
