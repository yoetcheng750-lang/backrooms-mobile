import { expect, it } from 'vitest';
import { loadSanity, restoreSanity, stepSanity } from './sanity';

it('旧档案默认满理智，存档里的零值可恢复', () => {
  expect(loadSanity(undefined)).toBe(1);
  expect(loadSanity(NaN)).toBe(1);
  expect(loadSanity(0)).toBe(0);
});

it('黑暗和追逐损失可叠加，正常明亮时恢复', () => {
  const dark = stepSanity(1, 12, false, false);
  expect(dark).toBeLessThan(1);
  expect(stepSanity(1, 60, false, false)).toBeGreaterThan(0);
  expect(stepSanity(1, 12, false, true)).toBeLessThan(dark);
  expect(stepSanity(dark, 3, true, false)).toBeGreaterThan(dark);
});

it('归零后保持幻觉，杏仁水可以解除', () => {
  const lost = stepSanity(0.1, 20, false, true);
  expect(lost).toBe(0);
  expect(stepSanity(lost, 20, true, false)).toBe(0);
  expect(restoreSanity(lost)).toBe(0.45);
  expect(restoreSanity(0.9)).toBe(1);
});
