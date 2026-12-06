import { expect, it } from 'vitest';
import { createLevel, reachableCells, validateLevel } from './level';
import { openLevels } from './levels';
import { generate } from './maze';
import { steamPhase } from './operations';
import { addItem, createInventory, countItem, removeItem } from './inventory';

it('三关 96 个种子，任务物资和预设门可走到，总闸附近的门均在可用半径内', () => {
  for (const map of openLevels()) for (let seed = 101; seed < 133; seed += 1) {
    const grid = generate(seed, map.size, map.style);
    const level = createLevel(grid, grid.spawn.x, grid.spawn.y, map, seed);
    expect(validateLevel(grid, grid.spawn.x, grid.spawn.y, level).problems, map.id + '/' + seed).toEqual([]);
    const control = level.props.find(p => p.id === 'mains')!;
    const routes = reachableCells(grid, Math.floor(control.x / 3), Math.floor(control.z / 3));
    expect(level.exitOptions.length).toBeGreaterThan(0);
    for (const exit of level.props.filter(p => level.exitOptions.includes(p.id))) {
      expect(Math.hypot(exit.x-control.x, exit.z-control.z)).toBeLessThan(17);
      expect(routes.get(`${Math.floor(exit.x/3)},${Math.floor(exit.z/3)}`)).toBeLessThanOrEqual(10);
    }
    if (map.id === 'level-1') {
      expect(level.props.filter(p => p.feature === 'light')).toHaveLength(3);
      expect(level.props.some(p => p.feature === 'car')).toBe(true);
      expect(level.props.some(p => p.feature === 'alarm-car')).toBe(true);
    }
    if (map.id === 'level-2') {
      expect(level.props.filter(p => p.feature === 'isolation')).toHaveLength(2);
      expect(level.props.filter(p => p.feature === 'steam')).toHaveLength(4);
    }
    if (grid.warehouseExit) {
      const gate = grid.warehouseExit.gate;
      const closed = { ...grid, cells: grid.cells.slice() };
      closed.cells[gate.y * grid.w + gate.x] = 0;
      const beforeOpening = reachableCells(closed, grid.spawn.x, grid.spawn.y);
      for (const required of level.props.filter(p => p.kind === 'mains' || p.loot?.some(l => l.id === 'power_cell'))) {
        expect(beforeOpening.has(`${Math.floor(required.x/3)},${Math.floor(required.z/3)}`)).toBe(true);
      }
      for (const exit of level.props.filter(p => level.exitOptions.includes(p.id))) {
        expect(beforeOpening.has(`${Math.floor(exit.x/3)},${Math.floor(exit.z/3)}`)).toBe(false);
      }
    }
  }
}, 20_000);

it('蒸汽在压力、预警、喷射、冷却四个阶段循环', () => {
  expect([2,5.5,7,9.5,10.1].map(t => steamPhase(t,0,false))).toEqual(['pressure','warning','jet','cooldown','pressure']);
  expect(steamPhase(4.5,0,true)).toBe('jet');
});

it('扣任务电池失败时不会部分扣除，也不会消耗手电电池', () => {
  const bag = createInventory();
  addItem(bag,'battery',4);
  addItem(bag,'power_cell',2);
  expect(removeItem(bag,'power_cell',3)).toBe(false);
  expect(countItem(bag,'power_cell')).toBe(2);
  expect(countItem(bag,'battery')).toBe(4);
});
