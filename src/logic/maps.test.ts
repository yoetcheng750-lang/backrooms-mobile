import { expect, it } from 'vitest';
import { createLevel, reachableCells, validateLevel } from './level';
import { openLevels, questIdFor } from './levels';
import { CELL_SIZE_METERS, generate } from './maze';

it('三种布局的补给、任务和出口可达，出生区有近距离补给', () => {
  for (const map of openLevels()) {
    for (let seed = 1; seed <= 32; seed += 1) {
      const grid = generate(seed, map.size, map.style);
      const level = createLevel(grid, grid.spawn.x, grid.spawn.y, map, seed);
      const id = `${map.id} seed=${seed}`;
      const cells = reachableCells(grid, grid.spawn.x, grid.spawn.y);
      expect(cells.size, id).toBe(grid.cells.reduce((count, isFloor) => count + isFloor, 0));
      expect(validateLevel(grid, grid.spawn.x, grid.spawn.y, level).problems, id).toEqual([]);
      const lockers = level.props.filter((prop) => prop.kind === 'locker' && !prop.feature);
      expect(lockers, id).toHaveLength(map.supplies);
      const starter = lockers.find((prop) => prop.id === 'locker-4')!;
      const x = Math.floor(starter.x / CELL_SIZE_METERS);
      const y = Math.floor(starter.z / CELL_SIZE_METERS);
      expect(cells.get(`${x},${y}`), id).toBeLessThanOrEqual(9);
      expect(starter.loot?.map(({ id }) => id), id).toEqual(expect.arrayContaining(['battery', 'almond_water']));
      expect(level.quests[0]?.id, id).toBe(questIdFor(map));
    }
  }
}, 20_000);

it('同一尺寸和种子下，仓库和检修通道使用不同布局', () => {
  const size = { w: 64, h: 72 };
  const [lobby, warehouse, service] = (['lobby', 'warehouse', 'service'] as const).map((style) => generate(19, size, style));
  expect(warehouse!.cells).not.toEqual(lobby!.cells);
  expect(service!.cells).not.toEqual(warehouse!.cells);
});
