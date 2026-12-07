import { expect, it } from 'vitest';
import { createNightmare, nightmareEnabled } from './nightmare';
import type { MazeGrid } from './maze';

const player = { x: 16.5, z: 16.5, yaw: 0, pitch: 0, eyeY: 1.62 };
const dark = () => false;
function corridor(): MazeGrid {
  const grid: MazeGrid = { w: 16, h: 12, cells: new Uint8Array(192), spawn: { x: 5, y: 5 }, exits: [] };
  for (let x = 1; x <= 13; x += 1) grid.cells[5 * grid.w + x] = 1;
  return grid;
}

it('梦魇仅限 Level 2 的中高难度', () => {
  expect(nightmareEnabled('level-0', 'nightmare')).toBe(false);
  expect(nightmareEnabled('level-1', 'standard')).toBe(false);
  // 简单档只有细菌，没有梦魇
  expect(nightmareEnabled('level-2', 'calm')).toBe(false);
  expect(nightmareEnabled('level-2', 'standard')).toBe(true);
  expect(nightmareEnabled('level-2', 'nightmare')).toBe(true);
});

it('保护期内不出现，灯亮着不出现，灯暗满两秒才刷出', () => {
  const nightmare = createNightmare(corridor(), 60, false, () => 0);
  // 保护期（60s）内无论多暗都不刷
  expect(nightmare.advance(59, player, true, true, dark).presence).toBeUndefined();
  // 保护期过了，但灯一直亮着 —— 不刷
  expect(nightmare.advance(5, player, true, true, () => true).presence).toBeUndefined();
  // 灯开始变暗 1.9 秒 —— 还差一点
  expect(nightmare.advance(1.9, player, true, true, dark).presence).toBeUndefined();
  // 满 2 秒 —— 刷出
  expect(nightmare.advance(0.2, player, true, true, dark).presence).toBeDefined();
});

it('刷出后不会因为灯重新亮起而消失', () => {
  const nightmare = createNightmare(corridor(), 0, false, () => 0);
  // 分两步走：先跨过 2 秒暗期刷出，避免一次调用把注视计时也一起推满
  expect(nightmare.advance(2.1, player, true, true, dark).presence).toBeDefined();
  // 灯全亮、手电全开，梦魇仍然在
  expect(nightmare.advance(1, player, true, true, () => true).presence).toBeDefined();
  expect(nightmare.advance(1, player, true, true, () => true).presence).toBeDefined();
});

it('被墙体挡住时刷不出来', () => {
  const blocked = corridor();
  blocked.cells.fill(0); blocked.cells[5 * blocked.w + 5] = 1;
  expect(createNightmare(blocked, 0, false).advance(100, player, true, true, dark).presence).toBeUndefined();
});

it('盯着它满五秒就消失，中途移开视线要重新计', () => {
  const nightmare = createNightmare(corridor(), 0, false, () => 0);
  const point=nightmare.advance(2.1, player, true, true, dark).presence!;
  const watch={...player,yaw:Math.atan2(point.z-player.z,point.x-player.x)};
  expect(nightmare.advance(4, watch, true, true, () => true).presence?.gazeSeconds).toBe(4);
  // 低头看地板 —— 视线断了，计数归零
  expect(nightmare.advance(0.1, { ...watch, pitch: 0.7 }, true, true, dark).presence?.gazeSeconds).toBe(0);
  // 重新盯满 5 秒，消失
  expect(nightmare.advance(4.9, watch, true, true, () => true).presence).toBeDefined();
  expect(nightmare.advance(0.2, watch, true, true, () => true).presence).toBeUndefined();
});

it('接近梦魇会触发死亡，藏匿期间隔墙安全', () => {
  const nightmare = createNightmare(corridor(), 60, false, () => 0);
  const presence=nightmare.advance(76, player, true, true, dark).presence!;
  const near={ ...player, x:presence.x, z:presence.z };
  expect(nightmare.advance(0.1, near, false, false, dark).killed).toBeUndefined();
  expect(nightmare.advance(0.1, near, false, true, dark).killed).toBe(true);
});
