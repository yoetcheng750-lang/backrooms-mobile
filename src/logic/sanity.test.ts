import { expect, it } from 'vitest';
import { loadSanity, restoreSanity, stepSanity } from './sanity';

it('旧档案默认满理智，存档里的零值保留', () => {
  expect(loadSanity(undefined)).toBe(1);
  expect(loadSanity(NaN)).toBe(1);
  expect(loadSanity(0)).toBe(0);
});

it('活动时间每分钟消耗 2 点，理智下限为零', () => {
  expect(stepSanity(1, 60)).toBeCloseTo(.98);
  expect(stepSanity(.01, 60)).toBe(0);
  expect(stepSanity(.5, 0)).toBe(.5);
});

it('杏仁水恢复 50 点并限制到满理智', () => {
  expect(restoreSanity(0)).toBe(.5);
  expect(restoreSanity(.9)).toBe(1);
});
