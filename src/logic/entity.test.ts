import { describe, expect, it } from 'vitest';
import type { MazeGrid } from './maze';
import { CELL_SIZE_METERS, isWalkable } from './maze';
import {
  DEFAULT_ENTITY,
  createEntity,
  entityCell,
  entityConfig,
  hasLineOfSight,
  stepEntity,
  type EntityState,
} from './entity';

describe('entity configuration presets', () => {
  it('reuses immutable presets instead of allocating a config per simulation tick', () => {
    expect(entityConfig('hound', false)).toBe(entityConfig('hound', true));
    expect(entityConfig('skinstealer', true)).toBe(entityConfig('skinstealer', true));
    expect(entityConfig('skinstealer', true)).not.toBe(entityConfig('skinstealer', false));
    expect(entityConfig('wanderer', false)).toBe(DEFAULT_ENTITY);
  });
});

/** 全开地图，可选地把某些格设为墙 */
function makeGrid(w: number, h: number, solid: (gx: number, gy: number) => boolean = () => false): MazeGrid {
  const cells = new Uint8Array(w * h);
  for (let gy = 0; gy < h; gy += 1) {
    for (let gx = 0; gx < w; gx += 1) {
      cells[gy * w + gx] = solid(gx, gy) ? 0 : 1;
    }
  }
  return { w, h, cells, spawn: { x: 1, y: 1 }, exits: [] };
}

function cellCenter(gx: number, gy: number): { x: number; z: number } {
  return { x: (gx + 0.5) * CELL_SIZE_METERS, z: (gy + 0.5) * CELL_SIZE_METERS };
}

function run(
  grid: MazeGrid,
  state: EntityState,
  player: { x: number; z: number },
  loudness: number,
  seconds: number,
  dt = 1 / 30,
): void {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i += 1) stepEntity(grid, state, player, loudness, dt);
}

describe('视线', () => {
  it('同一行没有遮挡时可见，被墙挡住时不可见', () => {
    const open = makeGrid(12, 6);
    expect(hasLineOfSight(open, { x: 1, y: 3 }, { x: 10, y: 3 })).toBe(true);

    const walled = makeGrid(12, 6, (gx) => gx === 6);
    expect(hasLineOfSight(walled, { x: 1, y: 3 }, { x: 10, y: 3 })).toBe(false);
    expect(hasLineOfSight(walled, { x: 7, y: 3 }, { x: 10, y: 3 })).toBe(true);
  });
});

describe('感知与状态机', () => {
  it('玩家在视野内且无遮挡时，警觉度拉满并进入 chase', () => {
    const grid = makeGrid(20, 10);
    const entity = createEntity(grid, { x: 2, y: 5 }, 7);
    const player = cellCenter(7, 5);

    run(grid, entity, player, 0, 1.5);

    expect(entity.alert).toBeGreaterThanOrEqual(DEFAULT_ENTITY.chaseThreshold);
    expect(entity.mode).toBe('chase');
  });

  it('墙后的跑动声会被削弱，只引来调查不会立刻锁定', () => {
    const grid = makeGrid(20, 10, (gx) => gx === 5);
    const entity = createEntity(grid, { x: 1, y: 5 }, 3);
    // 6 格 = 18 米：在听觉范围内，但超过视线距离，且中间隔了一堵墙
    const player = cellCenter(7, 5);

    run(grid, entity, player, 1, 2.5);

    expect(entity.mode).toBe('investigate');
    // 隔墙后被衰减，2.5 秒内拉不满
    expect(entity.alert).toBeGreaterThan(0.3);
    expect(entity.alert).toBeLessThan(0.9);
    expect(entity.mode).not.toBe('chase');
  });

  it('同样距离但中间没墙时，警觉上升明显更快', () => {
    const openGrid = makeGrid(20, 10);
    const walledGrid = makeGrid(20, 10, (gx) => gx === 5);

    const a = createEntity(openGrid, { x: 1, y: 5 }, 3);
    run(openGrid, a, cellCenter(7, 5), 1, 2.5);

    const b = createEntity(walledGrid, { x: 1, y: 5 }, 3);
    run(walledGrid, b, cellCenter(7, 5), 1, 2.5);

    expect(a.alert).toBeGreaterThan(b.alert);
  });

  it('蹲行隔着墙几乎听不见', () => {
    // 18 米、隔一堵墙、蹲行：衰减后低于听觉阈值
    const grid = makeGrid(20, 10, (gx) => gx === 5);
    const entity = createEntity(grid, { x: 1, y: 5 }, 3);
    run(grid, entity, cellCenter(7, 5), 0.12, 3);

    expect(entity.alert).toBeLessThan(0.05);
    expect(entity.mode).toBe('patrol');
  });

  it('玩家静止且距离超过听觉范围时警觉度保持 0', () => {
    const grid = makeGrid(40, 10);
    const entity = createEntity(grid, { x: 1, y: 5 }, 11);
    const player = cellCenter(36, 5);

    run(grid, entity, player, 0, 2);

    expect(entity.alert).toBe(0);
    expect(entity.mode).toBe('patrol');
  });

  it('跟丢之后警觉度衰减，最终回到 patrol', () => {
    const grid = makeGrid(24, 10);
    const entity = createEntity(grid, { x: 2, y: 5 }, 5);
    const player = cellCenter(6, 5);

    run(grid, entity, player, 1, 1.5);
    expect(entity.mode).toBe('chase');

    // 玩家瞬移走远并保持安静：警觉度先落到 investigate 区间，耗尽后才回 patrol
    run(grid, entity, cellCenter(22, 9), 0, 6);
    expect(entity.mode).toBe('investigate');
    run(grid, entity, cellCenter(22, 9), 0, 20);
    expect(entity.mode).toBe('patrol');
    expect(entity.alert).toBe(0);
  });
});

it('实体刷新后 4 秒内保持巡逻，不进入追逐或抓取', () => {
  const grid = makeGrid(24, 10);
  const entity = createEntity(grid, { x: 2, y: 5 }, 17, 4);
  // 玩家站远处：保护期内实体仍会巡逻推进，贴太近会在解除瞬间直接被抓
  const player = cellCenter(20, 5);
  run(grid, entity, player, 1, 3.9);
  expect(entity.mode).toBe('patrol');
  expect(entity.grabbed).toBe(false);
  run(grid, entity, player, 1, 0.2);
  expect(entity.spawnProtection).toBe(0);
  // 保护解除后不再受限；该距离下未必已进追逐，但绝不应立刻完成抓取
  expect(entity.mode).not.toBe('grab');
  expect(entity.grabbed).toBe(false);
});

it('玩家躲进墙格后，记忆计时结束先转入调查而不是立即巡逻', () => {
  const grid = makeGrid(20, 10, (gx) => gx === 7);
  const entity = createEntity(grid, { x: 3, y: 5 }, 19);
  entity.mode = 'chase';
  entity.alert = 1;
  entity.memory = DEFAULT_ENTITY.memoryTime;
  entity.lastKnown = cellCenter(6, 5);
  const hiddenPlayer = cellCenter(7, 5); // 实体墙格：视线检查会判定遮挡
  run(grid, entity, hiddenPlayer, 0, DEFAULT_ENTITY.memoryTime + 0.08);
  expect(entity.mode).toBe('investigate');
  expect(entity.lastKnown).toEqual(cellCenter(6, 5));
});

describe('移动', () => {
  it('两个墙角之间无法直视或隔墙触发抓取', () => {
    const grid = makeGrid(7, 7, (gx, gy) => (gx === 2 && gy === 3) || (gx === 3 && gy === 2));
    expect(hasLineOfSight(grid, { x: 2, y: 2 }, { x: 3, y: 3 })).toBe(false);
    const entity = createEntity(grid, { x: 2, y: 2 });
    entity.x = entity.z = 8.8;
    const result = stepEntity(grid, entity, { x: 9.2, z: 9.2 }, 0, 1 / 60);
    expect(result.grabbed).toBe(false);
  });

  it('追人时每一步所在格都可通行，不会穿墙', () => {
    const grid = makeGrid(26, 14, (gx, gy) => gx % 6 === 0 && gy < 12);
    const entity = createEntity(grid, { x: 2, y: 2 }, 13);
    const player = cellCenter(23, 11);

    for (let i = 0; i < 600; i += 1) {
      stepEntity(grid, entity, player, 1, 1 / 30);
      const cell = entityCell(entity);
      expect(isWalkable(grid, cell.x, cell.y)).toBe(true);
    }
  });

  it('贴近玩家会触发抓取', () => {
    const grid = makeGrid(12, 8);
    const entity = createEntity(grid, { x: 5, y: 4 }, 2);
    const player = cellCenter(5, 4);

    const info = stepEntity(grid, entity, player, 1, 1 / 60);
    expect(info.grabbed).toBe(true);
    expect(info.mode).toBe('grab');
  });

  it('相同 seed 与相同输入产生完全相同的轨迹', () => {
    const grid = makeGrid(24, 16, (gx, gy) => gx % 5 === 0 || gy % 7 === 0);
    const a = createEntity(grid, { x: 3, y: 3 }, 42);
    const b = createEntity(grid, { x: 3, y: 3 }, 42);
    const player = cellCenter(15, 9);

    const traceA: number[] = [];
    const traceB: number[] = [];
    for (let i = 0; i < 300; i += 1) {
      stepEntity(grid, a, player, i % 3 === 0 ? 1 : 0, 1 / 30);
      stepEntity(grid, b, player, i % 3 === 0 ? 1 : 0, 1 / 30);
      traceA.push(a.x, a.z);
      traceB.push(b.x, b.z);
    }

    expect(traceA).toEqual(traceB);
  });

  it('追逐速度明显快过巡逻速度', () => {
    const grid = makeGrid(30, 10);
    const chaser = createEntity(grid, { x: 2, y: 5 }, 1);
    const patroller = createEntity(grid, { x: 2, y: 5 }, 1);
    // 4 格 = 12 米：在视线范围（16 米）内
    const player = cellCenter(6, 5);

    run(grid, chaser, player, 1, 4);
    // 让另一个只巡逻：玩家放得很远且安静
    run(grid, patroller, cellCenter(200, 200), 0, 4);

    // 4 秒内它应该已经从 12 米外追到玩家（chase 或直接抓住）
    expect(['chase', 'grab']).toContain(chaser.mode);
    expect(chaser.grabbed || Math.hypot(chaser.x - 6 * 3 - 1.5, chaser.z - 5 * 3 - 1.5) < 4).toBe(true);
    expect(patroller.mode).toBe('patrol');
    expect(DEFAULT_ENTITY.chaseSpeed).toBeGreaterThan(DEFAULT_ENTITY.patrolSpeed * 2);
  });
});

it('隔离的小房间仍能从连通的地面选出巡逻路线', () => {
  const grid = makeGrid(24, 20, (x, y) => y !== 3 || x < 3 || x > 5);
  const start = cellCenter(4, 3);
  const entity = createEntity(grid, { x: 4, y: 3 }, 12);
  run(grid, entity, cellCenter(17, 15), 0, 1);
  expect(Math.hypot(entity.x - start.x, entity.z - start.z)).toBeGreaterThan(1);
  expect(isWalkable(grid, entityCell(entity).x, entityCell(entity).y)).toBe(true);
});

it('凹室中的玩家即使距离近也不会被直接抓取', () => {
  const grid = makeGrid(12, 12);
  const entity = createEntity(grid, { x: 4, y: 4 }, 12);
  const player = { x: entity.x + 0.7, z: entity.z };
  expect(stepEntity(grid, entity, player, 0, 1 / 30, undefined, [], true).grabbed).toBe(false);
});

it('藏匿时实体保留搜寻状态，不能隔着洞口抓住玩家', () => {
  const grid = { w: 12, h: 12, cells: new Uint8Array(144).fill(1), spawn: { x: 2, y: 2 }, exits: [] };
  const enemy = createEntity(grid);
  enemy.mode = 'chase';
  for (let frame=0;frame<60;frame+=1) {
    const result = stepEntity(grid, enemy, {x:8,z:7.5}, 1, 1/60, undefined, [], true, {x:7.5,z:7.5});
    expect(result.grabbed).toBe(false);
  }
  expect(enemy.mode).toBe('search');
});
