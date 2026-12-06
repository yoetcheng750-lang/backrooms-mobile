import { expect, it } from 'vitest';
import { GRAB_DURATION, grabPose } from './grab';
import { lampFlickerSchedule, lampOutput, lampSeed } from './lobbyLighting';

it('处决先伸手再拉扯，减少动态效果时取消抖动', () => {
  expect(grabPose(0.28, false).reach).toBeGreaterThan(0.7);
  expect(grabPose(0.28, false).pull).toBe(0);
  expect(grabPose(0.6, false).shake).toBeGreaterThan(0.8);
  expect(grabPose(0.6, true).shake).toBe(0);
  expect(grabPose(GRAB_DURATION, false).pull).toBe(1);
});

it('正常灯管恒亮，故障灯以独立相位轻微短闪', () => {
  const seed = lampSeed(1, 1);
  const lamp = { x: 1.5, z: 1.5, seed, ...lampFlickerSchedule(seed), flicker: true };
  const samples = Array.from({ length: 6400 }, (_, n) => lampOutput(lamp, n / 100));
  expect(samples.filter((value) => value < 0.999).length).toBeLessThan(200);
  expect(Math.min(...samples)).toBeCloseTo(0.78);
  expect(lampOutput({ ...lamp, flicker: false }, 7)).toBe(1);
  expect(lampSeed(1, 1)).toBe(lampSeed(1, 1));
  expect(lampSeed(1, 1)).not.toBe(lampSeed(2, 1));
  const otherSeed = lampSeed(2, 1);
  const otherLamp = { ...lamp, seed: otherSeed, ...lampFlickerSchedule(otherSeed) };
  expect(Array.from({ length: 6400 }, (_, n) => Math.abs(lampOutput(lamp, n / 100) - lampOutput(otherLamp, n / 100)))
    .some((difference) => difference > 0.01)).toBe(true);
});
