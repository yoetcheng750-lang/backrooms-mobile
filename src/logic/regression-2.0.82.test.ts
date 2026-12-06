import { expect, it } from 'vitest';
import { addItem, createInventory, removeItem, cycleSlot } from './inventory';
import { QuestLog } from './quest';
import { createNightmare } from './nightmare';
import type { MazeGrid } from './maze';

it('拒绝小数、非法数量和非法切换，避免空物品堆与非法下标', () => {
  const inventory = createInventory();
  expect(addItem(inventory, 'battery', 0.5)).toBe(0);
  expect(inventory.slots.every(s => s === null)).toBe(true);
  expect(addItem(inventory, 'battery', 2)).toBe(2);
  expect(removeItem(inventory, 'battery', 0.5)).toBe(false);
  expect(inventory.slots[0]?.count).toBe(2);
  expect(cycleSlot(inventory, NaN)).toBe(0);
});

it('任务提示优先显示已解锁且未完成的步骤', () => {
  const quests = new QuestLog([{ id: 'q', title: '测试', steps: [
    { id: 'exit', text: '出口', requires: ['power'] }, { id: 'power', text: '供电' },
  ] }]);
  expect(quests.currentStep('q')?.def.id).toBe('power');
  expect(quests.complete('q', 'exit')).toBe(false);
  expect(quests.complete('q', 'power')).toBe(true);
  expect(quests.currentStep('q')?.def.id).toBe('exit');
});

it('梦魇暂停互动时不移动，墙体阻隔时不能直接穿墙靠近', () => {
  const grid: MazeGrid = { w: 16, h: 12, cells: new Uint8Array(192), spawn: { x: 5, y: 5 }, exits: [] };
  for (let x = 1; x <= 13; x++) grid.cells[5 * grid.w + x] = 1;
  const player = { x: 16.5, z: 16.5, yaw: 0, pitch: 0, eyeY: 1.62 };
  const nightmare = createNightmare(grid, 0, false, () => 0);
  const first = nightmare.advance(2.1, player, true, true, () => false).presence!;
  const x = first.x;
  expect(nightmare.advance(1, player, false, false, () => false).presence?.x).toBe(x);
  grid.cells[5 * grid.w + 7] = 0;
  expect(nightmare.advance(1, player, false, true, () => false).presence?.x).toBe(x);
  expect(nightmare.advance(NaN, player, true, true, () => false).presence?.x).toBe(x);
});
