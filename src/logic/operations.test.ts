import { expect, it } from 'vitest';
import { createLevel, reachableCells, validateLevel } from './level';
import { openLevels } from './levels';
import { generate } from './maze';
import { steamExposure, steamPhase } from './operations';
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
      const steam = level.props.filter(p => p.feature === 'steam');
      expect(steam).toHaveLength(4);
      expect(level.hideSpots.length).toBeGreaterThanOrEqual(24);
      expect(level.props.filter(p => p.id.startsWith('service-supply-'))).toHaveLength(5);
      for (const source of steam) {
        const { gx, gy, dx, dz } = source.wall!;
        const centerX = (gx + 0.5) * 3;
        const centerZ = (gy + 0.5) * 3;
        expect(grid.cells[(gy - dz) * grid.w + gx - dx]).toBe(0);
        expect([
          { x: centerX, z: centerZ },
          { x: centerX - 1.19 * dx, z: centerZ - 1.19 * dz },
          { x: centerX + 1.19 * dx, z: centerZ + 1.19 * dz },
        ].every(pos => steamExposure({ ...source, wall: source.wall! }, pos, pos) === 1)).toBe(true);
        expect(level.hideSpots.some(spot => spot.wall.gx === gx && spot.wall.gy === gy)).toBe(false);
      }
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
  // 周期 11s，压力 4.4s、预警 1.4s、喷射 4s、冷却 1.2s
  expect([2, 5, 8.5, 10.3, 11.5].map(t => steamPhase(t, 0, false)))
    .toEqual(['pressure', 'warning', 'jet', 'cooldown', 'pressure']);
  // 紧急周期 9s：压力 2.4s、预警 1.4s、喷射 4s、冷却 1.2s
  expect(steamPhase(6.5, 0, true)).toBe('jet');
  expect(steamPhase(3, 0, true)).toBe('warning');
});

it('扣任务电池失败时不会部分扣除，也不会消耗手电电池', () => {
  const bag = createInventory();
  addItem(bag,'battery',4);
  addItem(bag,'power_cell',2);
  expect(removeItem(bag,'power_cell',3)).toBe(false);
  expect(countItem(bag,'power_cell')).toBe(2);
  expect(countItem(bag,'battery')).toBe(4);
});


it('蒸汽以实际经过时间结算，快跑穿过会受伤，离开喷射带后不掉血', () => {
  const source = { x: 0.32, z: 1.5, wall: { gx: 0, gy: 0, dx: -1, dz: 0 } };
  expect(steamExposure(source, { x: 0.3, z: 1.5 }, { x: 0.3, z: 1.5 })).toBe(1);
  expect(steamExposure(source, { x: 2.7, z: 0 }, { x: 2.7, z: 4 })).toBeCloseTo(0.515);
  expect(steamExposure(source, { x: 2.7, z: 0 }, { x: 2.7, z: 0 })).toBe(0);
  expect(steamExposure(source, { x: 3.1, z: 1.5 }, { x: 3.1, z: 1.5 })).toBe(0);
});

import { canUseExit } from './operations';
it('a saved exit key cannot bypass the Level 1 shutter, power, or selected door',()=>{
  expect(canUseExit('level-1',true,.01,'exit-a','exit-a')).toBe(false);
  expect(canUseExit('level-1',true,0,'exit-a','exit-a')).toBe(true);
  expect(canUseExit('level-1',false,0,'exit-a','exit-a')).toBe(false);
  expect(canUseExit('level-1',true,0,'exit-a','exit-b')).toBe(false);
  expect(canUseExit('level-2',true,0,'exit-a','exit-a')).toBe(true);
});
