import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS, renderSize, resolveShadows } from './quality';

describe('场景内部渲染尺寸', () => {
  it('16:9 下高档是真 1080P，中档是真 720P，低档采用 540P', () => {
    expect(renderSize(915, 514.6875, QUALITY_PRESETS.high.shortEdge, 4096)).toEqual({ width: 1920, height: 1080 });
    expect(renderSize(800, 450, QUALITY_PRESETS.medium.shortEdge, 4096)).toEqual({ width: 1280, height: 720 });
    expect(renderSize(800, 450, QUALITY_PRESETS.low.shortEdge, 4096)).toEqual({ width: 960, height: 540 });
  });

  it('宽屏与竖屏保留比例', () => {
    expect(renderSize(960, 432, 1080, 4096)).toEqual({ width: 2400, height: 1080 });
    expect(renderSize(432, 960, 1080, 4096)).toEqual({ width: 1080, height: 2400 });
  });

  it('GPU 尺寸限额生效且不拉伸画面', () => {
    expect(renderSize(960, 432, 1080, 2048)).toEqual({ width: 2048, height: 921 });
  });
});

it('阴影单独覆盖画质，自动档随画质选择并保留远景距离', () => {
  expect(resolveShadows('auto', QUALITY_PRESETS.low).map).toBe(0);
  expect(resolveShadows('auto', QUALITY_PRESETS.medium).map).toBe(512);
  expect(resolveShadows('auto', QUALITY_PRESETS.high).map).toBe(1024);
  expect(resolveShadows('high', QUALITY_PRESETS.low).map).toBe(1024);
  expect(QUALITY_PRESETS.high.fogFar).toBeGreaterThan(80);
});
