import { describe, expect, it } from 'vitest';
import { generate } from './maze';
import { createLevel0, reachableCells, validateLevel } from './level';
import { canEnterHideSpot, generateHideSpots, hideViewYaw, hideTransitionPose, interpolateHidePosition } from './hiding';
import { placeLevel } from './level';

describe('墙体凹室候选', () => {
  it('只在出生点可达的墙面生成，远离出生点并保持稳定数量', () => {
    const grid = generate(20261205, { w: 44, h: 58 });
    const first = generateHideSpots(grid, grid.spawn.x, grid.spawn.y, 42);
    const second = generateHideSpots(grid, grid.spawn.x, grid.spawn.y, 42);
    expect(first.length).toBeGreaterThan(0);
    expect(first).toEqual(second);
    const reachable = reachableCells(grid, grid.spawn.x, grid.spawn.y);
    const reachableCount = reachable.size;
    expect(first.length).toBe(Math.max(1, Math.floor(reachableCount / 27)));
    for (const spot of first) {
      expect(reachable.get(`${spot.wall.gx},${spot.wall.gy}`)).toBeGreaterThanOrEqual(4);
      expect(grid.cells[spot.wall.gy * grid.w + spot.wall.gx]).toBe(1);
      const wallX = spot.wall.gx + spot.wall.dx;
      const wallY = spot.wall.gy + spot.wall.dz;
      expect(grid.cells[wallY * grid.w + wallX] ?? 0).not.toBe(1);
      const wallEdgeX = (spot.wall.gx + 0.5) * 3 + spot.wall.dx * 1.5;
      const wallEdgeZ = (spot.wall.gy + 0.5) * 3 + spot.wall.dz * 1.5;
      const inset = Math.hypot(spot.insideX - (wallEdgeX + spot.wall.dx * 0.82), spot.insideZ - (wallEdgeZ + spot.wall.dz * 0.82));
      expect(inset).toBeLessThan(0.001);
      expect(Math.hypot(spot.insideX - wallEdgeX, spot.insideZ - wallEdgeZ)).toBeLessThan(1.28);
    }
    for (let i = 0; i < first.length; i += 1) {
      for (let j = i + 1; j < first.length; j += 1) {
        expect(Math.max(Math.abs(first[i]!.wall.gx - first[j]!.wall.gx), Math.abs(first[i]!.wall.gy - first[j]!.wall.gy))).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('避开物件已经占用的墙面', () => {
    const grid = generate(20261205, { w: 44, h: 58 });
    const placed = placeLevel(grid, grid.spawn.x, grid.spawn.y, 7);
    const blocked = placed.props.flatMap((prop) => prop.wall ? [prop.wall] : []);
    const spots = generateHideSpots(grid, grid.spawn.x, grid.spawn.y, 7, blocked);
    for (const spot of spots) {
      expect(blocked.some((wall) => wall.gx === spot.wall.gx && wall.gy === spot.wall.gy && wall.dx === spot.wall.dx && wall.dz === spot.wall.dz)).toBe(false);
    }
  });


  it('生成后的关卡通过物件与躲藏点完整性校验', () => {
    const grid = generate(20261205, { w: 44, h: 58 });
    const level = createLevel0(grid, grid.spawn.x, grid.spawn.y, 20261205);
    expect(level.hideSpots.length).toBeGreaterThan(0);
    expect(validateLevel(grid, grid.spawn.x, grid.spawn.y, level)).toEqual({ ok: true, problems: [] });
  });

  it('必须在 1.3 米内并朝向洞口才可进入', () => {
    const spot = {
      id: 'hide-test', wall: { gx: 2, gy: 2, dx: 1, dz: 0 },
      entryX: 8.38, entryZ: 7.5, insideX: 9.82, insideZ: 7.5, yaw: 0,
    };
    expect(canEnterHideSpot({ x: 8, z: 7.5 }, 0, spot)).toBe(true);
    expect(canEnterHideSpot({ x: 6.5, z: 7.5 }, 0, spot)).toBe(false);
    expect(canEnterHideSpot({ x: 8, z: 7.5 }, Math.PI, spot)).toBe(false);
  });

  it('进入凹室后视线朝向洞口，不能朝向凹室背板', () => {
    const directions = [
      { dx: 1, dz: 0, yaw: 0, expected: Math.PI },
      { dx: -1, dz: 0, yaw: Math.PI, expected: 0 },
      { dx: 0, dz: 1, yaw: Math.PI / 2, expected: -Math.PI / 2 },
      { dx: 0, dz: -1, yaw: -Math.PI / 2, expected: Math.PI / 2 },
    ];
    for (const direction of directions) {
      const spot = {
        id: 'hide-direction', wall: { gx: 1, gy: 1, dx: direction.dx, dz: direction.dz },
        entryX: 0, entryZ: 0, insideX: 0, insideZ: 0, yaw: direction.yaw,
      };
      const actual = hideViewYaw(spot);
      expect(Math.atan2(Math.sin(actual - direction.expected), Math.cos(actual - direction.expected))).toBeCloseTo(0, 8);
    }
  });

  it('进入和离开动画都平滑地连接入口与凹室内部', () => {
    const spot = {
      id: 'hide-test', wall: { gx: 2, gy: 2, dx: 1, dz: 0 },
      entryX: 8.38, entryZ: 7.5, insideX: 9.82, insideZ: 7.5, yaw: 0,
    };
    expect(interpolateHidePosition(spot, 0, true)).toEqual({ x: spot.entryX, z: spot.entryZ });
    expect(interpolateHidePosition(spot, 1, true)).toEqual({ x: spot.insideX, z: spot.insideZ });
    expect(interpolateHidePosition(spot, 0, false)).toEqual({ x: spot.insideX, z: spot.insideZ });
    expect(interpolateHidePosition(spot, 1, false)).toEqual({ x: spot.entryX, z: spot.entryZ });
  });
});

it('先贴齐洞口并蹲低，从洞内完全退出后再起身', () => {
  const spot = { id: 'pose', wall: { gx: 2, gy: 2, dx: 1, dz: 0 }, entryX: 8.38, entryZ: 7.5,
    insideX: 9.82, insideZ: 7.5, yaw: 0 };
  expect(hideTransitionPose(spot, 0.4, true, { x: 8, z: 8.4 })).toEqual({ x: 8.38, z: 7.5, blend: 1 });
  expect(hideTransitionPose(spot, 0.72, false, { x: 9.82, z: 7.5 })).toEqual({ x: 8.38, z: 7.5, blend: 1 });
});
