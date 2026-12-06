import { expect, it } from 'vitest';
import { GRAB_DURATION, grabPose } from './grab';
import { lampOutput, lampSeed } from './lobbyLighting';

it('处决先伸手再拉扯，减少动态效果时取消抖动', () => {
  expect(grabPose(0.28, false).reach).toBeGreaterThan(0.7);
  expect(grabPose(0.28, false).pull).toBe(0);
  expect(grabPose(0.6, false).shake).toBeGreaterThan(0.8);
  expect(grabPose(0.6, true).shake).toBe(0);
  expect(grabPose(GRAB_DURATION, false).pull).toBe(1);
});

it('正常灯管恒亮，故障灯具有独立节奏、短促闪烁和少量数秒熄灭', () => {
  const lamp = { x: 1.5, z: 1.5, flicker: true };
  const otherLamp = { x: 4.5, z: 1.5, flicker: true };
  const samples = Array.from({ length: 6000 }, (_, n) => lampOutput(lamp, n / 100));
  const otherSamples = Array.from({ length: 6000 }, (_, n) => lampOutput(otherLamp, n / 100));
  expect(lampSeed(lamp)).not.toBe(lampSeed(otherLamp));
  expect(samples.some((value) => value === 0)).toBe(true);
  expect(samples.filter((value) => value < 0.5).length).toBeGreaterThan(45);
  expect(samples.filter((value) => value < 0.5).length).toBeLessThan(1200);
  expect(samples).not.toEqual(otherSamples);
  expect(lampOutput({ ...lamp, flicker: false }, 7)).toBe(1);
});
