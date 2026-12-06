import { expect, it } from 'vitest';
import { generate } from './maze';
import { createLevel0, validateLevel } from './level';

it('四组地图尺寸各 100 个种子都具备可达且不共格的主线物件', { timeout: 30_000 }, () => {
  for (const [w, h] of [[16, 16], [22, 30], [64, 76], [80, 80]] as const) {
    for (let seed = 1; seed <= 100; seed += 1) {
      const grid = generate(seed, { w, h });
      const level = createLevel0(grid, grid.spawn.x, grid.spawn.y, seed);
      const result = validateLevel(grid, grid.spawn.x, grid.spawn.y, level);
      expect(result.problems, `${w} × ${h}, seed ${seed}`).toEqual([]);
    }
  }
});
