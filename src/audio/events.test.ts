import { afterEach, expect, it, vi } from 'vitest';
import { createEventAudio } from './events';

afterEach(() => vi.unstubAllGlobals());

it('只给细菌接通专用处决，归零嗡鸣只创建一个循环并可停止', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]))));
  const active: Array<{ loop: boolean; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  const gain = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelAndHoldAtTime: vi.fn() };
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
  await vi.waitFor(() => expect(audio.chaseSample()).toBeDefined());
  expect(audio.playExecution('wanderer')).toBe(false);
  expect(audio.playExecution()).toBe(false);
  expect(active).toHaveLength(0);
  expect(audio.playExecution('bacteria')).toBe(true);
  expect(audio.playExecution('bacteria')).toBe(true);
  audio.setHum(true);
  audio.setHum(true);
  expect(active).toHaveLength(2);
  expect(active[0]?.loop).toBe(false);
  expect(active[1]?.loop).toBe(true);
  audio.setHum(false);
  expect(active[1]?.stop).toHaveBeenCalledOnce();
  audio.dispose();
});
