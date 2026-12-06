import { expect, it } from 'vitest';
import { createNightmare } from './nightmare';
import type { MazeGrid } from './maze';

const player = { x: 16.5, z: 16.5 };
function corridor(): MazeGrid {
  const grid: MazeGrid = { w: 16, h: 12, cells: new Uint8Array(192), spawn: { x: 5, y: 5 }, exits: [] };
  for (let x = 1; x <= 13; x += 1) grid.cells[5 * grid.w + x] = 1;
  return grid;
}

it('保护期内和候选格全亮时不出现，等到同一条走廊前方变暗再出现', () => {
  const nightmare = createNightmare(corridor(), () => 0);
  const darkSpot = ({ x }: { x: number }) => x !== 28.5;
  expect(nightmare.advance(59, player, 0, true, darkSpot)).toBeUndefined();
  expect(nightmare.advance(1, player, 0, true, () => true)).toBeUndefined();
  expect(nightmare.advance(2, player, 0, true, darkSpot)).toMatchObject({ x: 28.5, z: 16.5 });
});

it('墙和关闭的遭遇阻止生成；照亮已出现的位置会驱散梦魇并进入冷却', () => {
  const grid = corridor();
  grid.cells[5 * grid.w + 7] = 0;
  expect(createNightmare(grid).advance(60, player, 0, true, () => false)).toBeUndefined();
  const nightmare = createNightmare(corridor(), () => 0);
  expect(nightmare.advance(60, player, 0, false, () => false)).toBeUndefined();
  expect(nightmare.advance(60, player, 0, true, () => false)).toBeDefined();
  expect(nightmare.advance(0.1, player, 0, true, () => true)).toBeUndefined();
  expect(nightmare.advance(12, player, 0, true, () => false)).toBeUndefined();
  expect(nightmare.advance(1.1, player, 0, true, () => false)).toBeDefined();
});
