import { describe, expect, it } from "vitest";
import { findPath, generate, isWalkable, neighbors } from "./maze";
import type { GridPoint, MazeGrid } from "./maze";

function walkableDistances(grid: MazeGrid, start: GridPoint): Int32Array {
  const distance = new Int32Array(grid.cells.length).fill(-1);
  const queue = new Int32Array(grid.cells.length);
  const startId = start.y * grid.w + start.x;
  queue[0] = startId;
  distance[startId] = 0;
  let tail = 1;

  for (let head = 0; head < tail; head += 1) {
    const id = queue[head]!;
    const x = id % grid.w;
    const y = Math.floor(id / grid.w);

    for (const next of neighbors(grid, x, y)) {
      const nextId = next.y * grid.w + next.x;
      if (distance[nextId] !== -1) continue;
      distance[nextId] = distance[id]! + 1;
      queue[tail] = nextId;
      tail += 1;
    }
  }

  return distance;
}

describe("generate", () => {
  it("同 seed 和尺寸生成完全一致的地图", () => {
    const first = generate(123456, { w: 64, h: 53 });
    const second = generate(123456, { w: 64, h: 53 });

    expect(first).toEqual(second);
    expect(first.cells).toBeInstanceOf(Uint8Array);
    expect(first.cells.length).toBe(64 * 53);
    expect(first.cells).not.toBe(second.cells);
  });

  it("不同 seed 生成不同的墙地分布", () => {
    const maps = [1, 2, 3, 4].map((seed) => generate(seed, 64).cells);
    const layouts = new Set(maps.map((cells) => cells.join("")));

    expect(layouts.size).toBe(maps.length);
  });

  it("对 100 组可复现的随机种子和尺寸抽样，所有可通行格都与出生点连通", () => {
    let state = 0x5eeda11;

    function nextSample(): number {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    }

    for (let index = 0; index < 100; index += 1) {
      const seed = nextSample();
      const w = 16 + ((nextSample() >>> 8) % 81);
      const h = 16 + ((nextSample() >>> 8) % 81);
      const grid = generate(seed, { w, h });

      expect(isWalkable(grid, grid.spawn.x, grid.spawn.y)).toBe(true);

      const distance = walkableDistances(grid, grid.spawn);
      const visitedCount = distance.reduce((count, value) => count + Number(value >= 0), 0);
      const floorCount = grid.cells.reduce((count, value) => count + Number(value === 1), 0);

      expect(visitedCount, `seed=${seed}, size=${w}×${h}`).toBe(floorCount);
      expect(grid.exits.length).toBeGreaterThan(0);
      for (const exit of grid.exits) {
        expect(distance[exit.y * grid.w + exit.x]).toBeGreaterThan(0);
      }
    }
  });

  it("最小尺寸与 27 格共墙布局也没有单向终止的可通行格", () => {
    for (const size of [16, 27, 64]) {
      const grid = generate(19, size);
      const distance = walkableDistances(grid, grid.spawn);

      for (let id = 0; id < grid.cells.length; id += 1) {
        if (grid.cells[id] !== 1) continue;
        expect(distance[id]).toBeGreaterThanOrEqual(0);
        expect(neighbors(grid, id % grid.w, Math.floor(id / grid.w)).length)
          .toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("最小地图保留一格厚的外墙和房间墙，以及两格宽的环形走廊", () => {
    const grid = generate(7, 16);

    for (let coordinate = 1; coordinate <= 14; coordinate += 1) {
      for (const lane of [1, 2, 13, 14]) {
        expect(isWalkable(grid, lane, coordinate)).toBe(true);
        expect(isWalkable(grid, coordinate, lane)).toBe(true);
      }
    }

    for (let y = 4; y < 12; y += 1) {
      for (let x = 4; x < 12; x += 1) {
        expect(isWalkable(grid, x, y)).toBe(true);
      }
    }

    const walls = [
      Array.from({ length: 8 }, (_, i) => ({ x: 3, y: 4 + i })),
      Array.from({ length: 8 }, (_, i) => ({ x: 12, y: 4 + i })),
      Array.from({ length: 8 }, (_, i) => ({ x: 4 + i, y: 3 })),
      Array.from({ length: 8 }, (_, i) => ({ x: 4 + i, y: 12 })),
    ];

    const doors = walls
      .map((wall) => wall.filter(({ x, y }) => isWalkable(grid, x, y)))
      .filter((door) => door.length > 0);

    expect(doors.length).toBeGreaterThanOrEqual(2);
    for (const door of doors) {
      expect([2, 3]).toContain(door.length);
      const first = door[0]!;
      const last = door[door.length - 1]!;
      expect(Math.abs(first.x - last.x) + Math.abs(first.y - last.y))
        .toBe(door.length - 1);
    }
  });

  it("拒绝过小或非整数的尺寸", () => {
    expect(() => generate(1, 15)).toThrow(RangeError);
    expect(() => generate(1, { w: 32, h: 16.5 })).toThrow(RangeError);
  });
});

describe("网格查询与寻路", () => {
  it("外墙封闭，越界和非整数坐标均不可通行", () => {
    const grid = generate(42, { w: 37, h: 51 });

    for (let x = 0; x < grid.w; x += 1) {
      expect(isWalkable(grid, x, 0)).toBe(false);
      expect(isWalkable(grid, x, grid.h - 1)).toBe(false);
    }
    for (let y = 0; y < grid.h; y += 1) {
      expect(isWalkable(grid, 0, y)).toBe(false);
      expect(isWalkable(grid, grid.w - 1, y)).toBe(false);
    }

    const invalidPoints = [
      { x: -1, y: 2 },
      { x: grid.w, y: 2 },
      { x: 2, y: -1 },
      { x: 2, y: grid.h },
      { x: 1.5, y: 2 },
      { x: 2, y: Number.NaN },
    ];

    for (const { x, y } of invalidPoints) {
      expect(isWalkable(grid, x, y)).toBe(false);
      expect(neighbors(grid, x, y)).toEqual([]);
    }

    // 边缘有可通行格的手制地图也不能跨行取邻居。
    const edgeGrid: MazeGrid = {
      w: 2,
      h: 2,
      cells: Uint8Array.of(1, 1, 1, 1),
      spawn: { x: 1, y: 0 },
      exits: [],
    };
    expect(neighbors(edgeGrid, 1, 0)).toEqual([{ x: 1, y: 1 }, { x: 0, y: 0 }]);
  });

  it("A* 返回出生点到出口的最短四向路径", () => {
    const grid = generate(314159, { w: 73, h: 58 });
    const distance = walkableDistances(grid, grid.spawn);

    for (const exit of grid.exits) {
      const path = findPath(grid, grid.spawn, exit);
      expect(path[0]).toEqual(grid.spawn);
      expect(path[path.length - 1]).toEqual(exit);
      expect(path.length - 1).toBe(distance[exit.y * grid.w + exit.x]);

      for (let index = 0; index < path.length; index += 1) {
        const point = path[index]!;
        expect(isWalkable(grid, point.x, point.y)).toBe(true);
        if (index === 0) continue;

        const previous = path[index - 1]!;
        expect(Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y)).toBe(1);
      }
    }
  });

  it("正确处理同格起终点、墙内终点、越界终点和断开的地面", () => {
    const grid: MazeGrid = {
      w: 3,
      h: 1,
      cells: Uint8Array.of(1, 0, 1),
      spawn: { x: 0, y: 0 },
      exits: [{ x: 2, y: 0 }],
    };

    expect(findPath(grid, grid.spawn, grid.spawn)).toEqual([grid.spawn]);
    expect(findPath(grid, grid.spawn, { x: 1, y: 0 })).toEqual([]);
    expect(findPath(grid, grid.spawn, { x: 3, y: 0 })).toEqual([]);
    expect(findPath(grid, grid.spawn, grid.exits[0]!)).toEqual([]);
  });
});
