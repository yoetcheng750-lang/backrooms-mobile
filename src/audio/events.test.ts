import { afterEach, expect, it, vi } from 'vitest';
import { createEventAudio } from './events';

afterEach(() => vi.unstubAllGlobals());

it('分开触发追逐、细菌处决与归零嗡鸣，重复更新不会叠播', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]))));
  const active: Array<{ loop: boolean; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  const gain = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelAndHoldAtTime: vi.fn(), setTargetAtTime: vi.fn() };
  const context = {
    currentTime: 0,
    decodeAudioData: vi.fn(async () => ({ duration: 1 })),
    createGain: () => ({ gain, connect: vi.fn(), disconnect: vi.fn() }),
    createBufferSource() {
      const source = { buffer: undefined, loop: false, start: vi.fn(), stop: vi.fn(), connect: this.createGain,
        disconnect: vi.fn() };
      active.push(source);
      return source;
    },
  };
  const audio = createEventAudio(context as unknown as AudioContext, {} as AudioNode);
  expect(audio.playExecution('wanderer')).toBe(false);
  expect(audio.playExecution()).toBe(false);
  expect(active).toHaveLength(0);
  await vi.waitFor(() => expect(audio.playExecution('bacteria')).toBe(true));
  expect(audio.playExecution('bacteria')).toBe(true);
  audio.setHum(true);
  audio.setHum(true);
  expect(active).toHaveLength(2);
  expect(active[0]?.loop).toBe(false);
  expect(active[1]?.loop).toBe(true);
  audio.setHum(false);
  expect(active[1]?.stop).toHaveBeenCalledOnce();
  audio.setChase(true);
  audio.setChase(true);
  expect(active).toHaveLength(3);
  expect(active[2]?.loop).toBe(true);
  audio.profile(1, 1, 0, true);
  expect(gain.setTargetAtTime).toHaveBeenCalledWith(1.35, 0, 0.12);
  audio.setChase(false);
  expect(active[2]?.stop).toHaveBeenCalledOnce();
  audio.setChase(true);
  expect(active).toHaveLength(4);
  audio.dispose();
  expect(active[3]?.stop).toHaveBeenCalledOnce();
});
