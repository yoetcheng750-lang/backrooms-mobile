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

it('梦魇仅限 Level 2，且不受难度限制', () => {
  expect(nightmareEnabled('level-0', 'nightmare')).toBe(false);
  expect(nightmareEnabled('level-1', 'standard')).toBe(false);
  // 低难度下也要有：之前这里返回 false，玩家看到的是「梦魇没了」
  expect(nightmareEnabled('level-2', 'calm')).toBe(true);
  expect(nightmareEnabled('level-2', 'standard')).toBe(true);
  expect(nightmareEnabled('level-2', 'nightmare')).toBe(true);
});

it('保护期、灯光和墙壁阻止出现，冷却期显著延长', () => {
  const nightmare = createNightmare(corridor(), 60, false, () => 0);
  expect(nightmare.advance(75, player, true, true, dark).presence).toBeUndefined();
  expect(nightmare.advance(1, player, true, true, () => true).presence).toBeUndefined();
  expect(nightmare.advance(6, player, true, true, dark).presence).toMatchObject({ x: 25.5, z: 16.5 });
  nightmare.advance(5, player, true, true, dark);
  expect(nightmare.advance(89, player, true, true, dark).presence).toBeUndefined();
  expect(nightmare.advance(1, player, true, true, dark).presence).toBeDefined();
  const blocked = corridor();
  blocked.cells[5 * blocked.w + 7] = 0;
  expect(createNightmare(blocked, 60, false).advance(100, player, true, true, dark).presence).toBeUndefined();
});

it('出现后手电无法赶走梦魇；视线离开后重新累计连续五秒', () => {
  const nightmare = createNightmare(corridor(), 60, false, () => 0);
  nightmare.advance(76, player, true, true, dark);
  expect(nightmare.advance(4, player, true, true, () => true).presence?.gazeSeconds).toBe(4);
  expect(nightmare.advance(0.1, { ...player, pitch: 0.7 }, true, true, dark).presence?.gazeSeconds).toBe(0);
  expect(nightmare.advance(4.9, player, false, true, dark).presence).toBeDefined();
  expect(nightmare.advance(0.1, player, false, true, dark).presence).toBeUndefined();
});

it('接近梦魇会触发死亡，藏匿期间隔墙安全', () => {
  const nightmare = createNightmare(corridor(), 60, false, () => 0);
  nightmare.advance(76, player, true, true, dark);
  expect(nightmare.advance(0.1, { ...player, x: 24.5 }, false, false, dark).killed).toBeUndefined();
  expect(nightmare.advance(0.1, { ...player, x: 24.5 }, false, true, dark).killed).toBe(true);
});
