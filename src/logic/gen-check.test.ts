import { describe, expect, it } from 'vitest';
import { generate } from './maze';
import { createLevel0, validateLevel } from './level';

describe('地图生成压力测试', () => {
  it('多种尺寸与种子下，配电箱都凑齐且物件不重叠', () => {
    const sizes = [16, 20, 24, 32, 40, 48];
    const failures: string[] = [];
    let checked = 0;

    for (const size of sizes) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const grid = generate(seed * 977 + size, size);
        const level = createLevel0(grid, grid.spawn.x, grid.spawn.y, seed);
        checked += 1;

        const breakers = level.props.filter((p) => p.kind === 'breaker');
        if (breakers.length < 2) {
          failures.push(`size=${size} seed=${seed}: 配电箱只有 ${breakers.length} 个`);
        }

        const validation = validateLevel(grid, grid.spawn.x, grid.spawn.y, level);
        if (!validation.ok) {
          failures.push(`size=${size} seed=${seed}: ${validation.problems.join('; ')}`);
        }

        // 物件之间不能同格
        const cells = level.props.map((p) => `${Math.floor(p.x / 3)},${Math.floor(p.z / 3)}`);
        if (new Set(cells).size !== cells.length) {
          failures.push(`size=${size} seed=${seed}: 有物件落在同一格`);
        }
      }
    }

    console.log(`检查了 ${checked} 张地图，失败 ${failures.length} 张`);
    if (failures.length > 0) console.log(failures.slice(0, 8).join('\n'));
    expect(failures).toEqual([]);
  });
});
