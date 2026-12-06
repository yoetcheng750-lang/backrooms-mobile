import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAmbient } from './samples';

class Sample {
  static readonly played: Array<{ source: string; volume: number }> = [];
  volume = 1;
  currentTime = 0;
  constructor(public src: string) {}
  play() {
    Sample.played.push({ source: this.src, volume: this.volume });
    return Promise.resolve();
  }
  pause() {}
}

beforeEach(() => {
  Sample.played.length = 0;
  vi.stubGlobal('Audio', Sample);
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => vi.unstubAllGlobals());

it('同一条采样回到播放池时音量不累乘，静音也不漏音', () => {
  const ambient = createAmbient(0.8);
  window.dispatchEvent(new Event('pointerdown'));
  for (let i = 0; i < 8; i += 1) ambient.playSample('door', 0.5);
  expect(Sample.played[0]?.source).toBe(Sample.played[4]?.source);
  expect(Sample.played.every(({ volume }) => Math.abs(volume - 0.28) < 0.000001)).toBe(true);
  ambient.setDucked(true);
  ambient.startWind();
  expect(Sample.played.at(-1)?.volume).toBeCloseTo(0.22 * 0.8 * 0.16);
  ambient.setDucked(false);
  ambient.playSample('door');
  expect(Sample.played.at(-1)?.volume).toBeCloseTo(0.56);
  ambient.setVolume(0);
  ambient.playSample('door');
  expect(Sample.played.at(-1)?.volume).toBe(0);
  ambient.dispose();
});
