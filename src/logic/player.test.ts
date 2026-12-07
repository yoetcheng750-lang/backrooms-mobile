import { describe, expect, it } from 'vitest';
import {
  CELL_SIZE_METERS,
  type MazeGrid,
} from './maze';
import {
  DEFAULT_PLAYER_CONFIG,
  PLAYER_RADIUS,
  bobOffset,
  cellCenter,
  cellRect,
  createPlayer,
  stepPlayer,
  worldToCell,
} from './player';
import type { PlayerInput, PlayerState } from './player';

/** 手制地图：solid(gx,gy) 返回 true 表示墙。越界永远算墙。 */
function makeGrid(w: number, h: number, solid: (gx: number, gy: number) => boolean): MazeGrid {
  const cells = new Uint8Array(w * h);
  for (let gy = 0; gy < h; gy += 1) {
    for (let gx = 0; gx < w; gx += 1) {
      cells[gy * w + gx] = solid(gx, gy) ? 0 : 1;
    }
  }
  return { w, h, cells, spawn: { x: 1, y: 1 }, exits: [] };
}

function input(partial: Partial<PlayerInput> = {}): PlayerInput {
  return { forward: 0, strafe: 0, yaw: 0, sprint: false, ...partial };
}

/** 点到所有墙块的最小距离（可用于断言"没有嵌进墙里"）。 */
function distanceToWalls(grid: MazeGrid, x: number, z: number): number {
  let best = Infinity;
  for (let gy = 0; gy < grid.h; gy += 1) {
    for (let gx = 0; gx < grid.w; gx += 1) {
      if (grid.cells[gy * grid.w + gx] === 1) continue;
      const r = cellRect(gx, gy);
      const nx = Math.max(r.minX, Math.min(x, r.maxX));
      const nz = Math.max(r.minZ, Math.min(z, r.maxZ));
      best = Math.min(best, Math.hypot(x - nx, z - nz));
    }
  }
  return best;
}

function run(grid: MazeGrid, state: PlayerState, inp: PlayerInput, seconds: number, dt = 1 / 60): void {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i += 1) stepPlayer(grid, state, inp, dt);
}

describe('坐标系', () => {
  it('格子与世界坐标互为逆变换', () => {
    expect(cellRect(0, 0)).toEqual({ minX: 0, maxX: 3, minZ: 0, maxZ: 3 });
    expect(cellRect(2, 3)).toEqual({ minX: 6, maxX: 9, minZ: 9, maxZ: 12 });

    const c = cellCenter(4, 5);
    expect(c).toEqual({ x: 13.5, z: 16.5 });
    expect(worldToCell(c.x, c.z)).toEqual({ x: 4, y: 5 });
  });

  it('出生点位于 spawn 格子的中心', () => {
    const grid = makeGrid(5, 5, () => false);
    const p = createPlayer(grid);
    expect(p).toMatchObject({ x: 4.5, z: 4.5, vx: 0, vz: 0, bob: 0, stamina: 1, crouching: false, mode: 'idle' });
  });
});

describe('移动', () => {
  it('摇杆幅度控制走路速度，走路和快走都恢复体力', () => {
    const grid = makeGrid(40, 40, () => false);
    const slow = createPlayer(grid);
    const fast = createPlayer(grid);
    slow.stamina = fast.stamina = 0.4;
    run(grid, slow, input({ forward: 0.3 }), 1);
    run(grid, fast, input({ forward: 1 }), 1);

    expect(slow.mode).toBe('walk');
    expect(slow.actualSpeed).toBeGreaterThan(0);
    expect(slow.actualSpeed).toBeLessThan(DEFAULT_PLAYER_CONFIG.walkSpeed);
    expect(slow.z).toBeCloseTo(4.5, 6);
    expect(slow.stamina).toBeCloseTo(0.45, 6);
    expect(fast.mode).toBe('jog');
    expect(fast.actualSpeed).toBeCloseTo(3.6, 6);
    expect(fast.stamina).toBeCloseTo(0.43, 6);
  });

  it('只有明确的持续跑步输入才能到达 5.4 m/s，松开后恢复快走', () => {
    const grid = makeGrid(80, 10, () => false);
    const p = createPlayer(grid);
    run(grid, p, input({ forward: 1, sprint: true }), 1);
    expect(p.mode).toBe('run');
    expect(p.actualSpeed).toBeCloseTo(5.4, 6);
    // 体力 +50% 后，1 秒冲刺消耗从 0.0775 降到 0.05165
    expect(p.stamina).toBeCloseTo(1 - 0.1033 * 0.5, 6);

    run(grid, p, input({ forward: 1 }), 0.5);
    expect(p.mode).toBe('jog');
    expect(p.actualSpeed).toBeCloseTo(3.6, 6);
    expect(p.stamina).toBeGreaterThan(0.93);
  });

  it('巧克力只在有效时间提高 10% 跑速，并降低三分之一的消耗', () => {
    const grid = makeGrid(80, 12, () => false);
    const ordinary = createPlayer(grid);
    const boosted = createPlayer(grid);
    boosted.chocolate = 12;
    const sprint = input({ forward: 1, sprint: true });
    run(grid, ordinary, sprint, 1);
    run(grid, boosted, sprint, 1);
    expect(boosted.actualSpeed).toBeCloseTo(ordinary.actualSpeed * 1.1);
    expect(1 - boosted.stamina).toBeCloseTo((1 - ordinary.stamina) * 2/3);
    expect(boosted.chocolate).toBeCloseTo(11);
  });

  it('耗到零会强制降档，快走超过两秒且不到 30% 也继续锁跑', () => {
    const grid = makeGrid(60, 10, () => false);
    const p = createPlayer(grid);
    const sprint = input({ forward: 1, sprint: true });
    p.stamina = 0.0001;
    stepPlayer(grid, p, sprint, 1 / 120);
    expect(p.stamina).toBe(0);
    expect(p.exhausted).toBe(true);
    expect(p.mode).toBe('jog');

    run(grid, p, sprint, 2.5);
    expect(p.stamina).toBeCloseTo(0.075, 5);
    expect(p.mode).toBe('jog');
    expect(p.exhausted).toBe(true);

    p.stamina = 0.299;
    stepPlayer(grid, p, sprint, 1 / 120);
    expect(p.mode).toBe('jog');
    p.stamina = 0.3;
    stepPlayer(grid, p, sprint, 1 / 120);
    expect(p.mode).toBe('run');
    expect(p.exhausted).toBe(false);
  });

  it('蹲下更慢，且不消耗体力', () => {
    const grid = makeGrid(40, 10, () => false);
    const p = createPlayer(grid);

    run(grid, p, input({ forward: 1, crouch: true }), 1);

    expect(p.mode).toBe('crouch');
    expect(p.stamina).toBeGreaterThanOrEqual(0.99);
    expect(p.x - 4.5).toBeLessThan(DEFAULT_PLAYER_CONFIG.crouchSpeed * 1.1);
  });

  it('松手后会减速停下，不会无限滑行', () => {
    const grid = makeGrid(60, 10, () => false);
    const p = createPlayer(grid);
    run(grid, p, input({ forward: 1 }), 1);
    run(grid, p, input(), 3);

    expect(Math.hypot(p.vx, p.vz)).toBeLessThan(1e-3);
  });

  it('yaw 决定朝向：yaw = π/2 时前进变为 +Z', () => {
    const grid = makeGrid(30, 30, () => false);
    const p = createPlayer(grid);
    const startX = p.x;
    run(grid, p, input({ forward: 1, yaw: Math.PI / 2 }), 1);

    expect(p.z - 4.5).toBeGreaterThan(2.5);
    expect(Math.abs(p.x - startX)).toBeLessThan(1e-6);
  });
});

describe('碰撞', () => {
  it('正面撞墙不会穿过去，且停在半径之外', () => {
    // 第 6 列是墙，玩家从第 1 格出发
    const grid = makeGrid(12, 5, (gx) => gx === 6);
    const p = createPlayer(grid);
    run(grid, p, input({ forward: 1, sprint: true }), 2);

    const wallLeftEdge = 6 * CELL_SIZE_METERS;
    expect(p.x).toBeLessThan(wallLeftEdge);
    expect(p.x).toBeLessThanOrEqual(wallLeftEdge - PLAYER_RADIUS + 1e-6);
    expect(distanceToWalls(grid, p.x, p.z)).toBeGreaterThanOrEqual(PLAYER_RADIUS - 1e-6);
  });

  it('贴着墙按跑没有实际位移，体力不会继续下降', () => {
    const grid = makeGrid(12, 5, (gx) => gx === 6);
    const p = createPlayer(grid);
    p.x = 6 * CELL_SIZE_METERS - PLAYER_RADIUS;
    p.stamina = 0.5;
    const sprint = input({ forward: 1, sprint: true });
    run(grid, p, sprint, 0.85);
    expect(p.actualSpeed).toBeCloseTo(0, 6);
    expect(p.stamina).toBeGreaterThanOrEqual(0.5);
  });

  it('斜向撞墙会沿墙滑行，不会卡死', () => {
    // 右侧第 6 列整面墙
    const grid = makeGrid(12, 40, (gx) => gx === 6);
    const p = createPlayer(grid);
    const startZ = p.z;

    // 朝右上 45° 冲 2 秒
    run(grid, p, input({ forward: 1, strafe: 1, sprint: true }), 2);

    expect(p.x).toBeLessThanOrEqual(6 * CELL_SIZE_METERS - PLAYER_RADIUS + 1e-6);
    // 沿墙方向仍应明显前进
    expect(p.z - startZ).toBeGreaterThan(3);
  });

  it('直角角落里不会陷进墙内，也能退出来', () => {
    // 右上角封死：gx>=6 或 gy>=6 为墙
    const grid = makeGrid(12, 12, (gx, gy) => gx >= 6 || gy >= 6);
    const p = createPlayer(grid);

    run(grid, p, input({ forward: 1, strafe: 1 }), 2);
    expect(distanceToWalls(grid, p.x, p.z)).toBeGreaterThanOrEqual(PLAYER_RADIUS - 1e-6);

    const cornerX = p.x;
    const cornerZ = p.z;
    run(grid, p, input({ forward: -1, strafe: -1 }), 1.5);
    expect(cornerX - p.x).toBeGreaterThan(1);
    expect(cornerZ - p.z).toBeGreaterThan(1);
    expect(distanceToWalls(grid, p.x, p.z)).toBeGreaterThanOrEqual(PLAYER_RADIUS - 1e-6);
  });

  it('低帧率（dt = 0.25s）也不会穿墙', () => {
    const grid = makeGrid(12, 5, (gx) => gx === 6);
    const p = createPlayer(grid);

    for (let i = 0; i < 8; i += 1) stepPlayer(grid, p, input({ forward: 1, sprint: true }), 0.25);

    expect(p.x).toBeLessThanOrEqual(6 * CELL_SIZE_METERS - PLAYER_RADIUS + 1e-6);
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.z)).toBe(true);
  });

  it('丢帧后不会把运动子步拉长到可以跨过整面墙', () => {
    const grid = makeGrid(12, 5, gx => gx === 4);
    const player = createPlayer(grid, { x: 3, y: 2 });
    const wallX = 4 * CELL_SIZE_METERS;
    player.x = wallX - PLAYER_RADIUS - .01;
    player.vx = DEFAULT_PLAYER_CONFIG.runSpeed;
    stepPlayer(grid, player, input({ forward: 1, sprint: true }), 12);
    expect(player.x).toBeLessThanOrEqual(wallX - PLAYER_RADIUS + 1e-6);
  });

  it('极端 dt 下位置仍然有限且不越界', () => {
    const grid = makeGrid(12, 12, (gx, gy) => gx === 0 || gy === 0 || gx === 11 || gy === 11);
    const p = createPlayer(grid);

    stepPlayer(grid, p, input({ forward: 1, strafe: 1 }), 5);
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.z)).toBe(true);
    expect(p.x).toBeGreaterThan(0);
    expect(p.z).toBeGreaterThan(0);
    expect(p.x).toBeLessThan(12 * CELL_SIZE_METERS);
    expect(p.z).toBeLessThan(12 * CELL_SIZE_METERS);
  });

  it('随机乱走 600 帧，任何时刻都不嵌进墙里', () => {
    const grid = makeGrid(20, 20, (gx, gy) => gx % 5 === 0 || gy % 7 === 0);
    const p = createPlayer(grid);

    let state = 12345;
    const rand = (): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x1_0000_0000;
    };

    for (let i = 0; i < 600; i += 1) {
      const inp = input({
        forward: rand() * 2 - 1,
        strafe: rand() * 2 - 1,
        yaw: rand() * Math.PI * 2,
        sprint: rand() > 0.5,
      });
      stepPlayer(grid, p, inp, 1 / 60);
      expect(distanceToWalls(grid, p.x, p.z)).toBeGreaterThanOrEqual(PLAYER_RADIUS - 1e-5);
    }
  });
});

describe('晃动', () => {
  it('移动时 bob 单调增长，静止时不变', () => {
    const grid = makeGrid(40, 10, () => false);
    const p = createPlayer(grid);
    const before = p.bob;

    run(grid, p, input({ forward: 1 }), 1);
    const moving = p.bob;
    expect(moving).toBeGreaterThan(before + 5);

    // 松手后还有一小段减速，减速期间 bob 继续走；停下来之后必须彻底停止
    run(grid, p, input(), 1);
    const settled = p.bob;
    expect(settled).toBeGreaterThan(moving);

    run(grid, p, input(), 1);
    expect(p.bob).toBeCloseTo(settled, 6);
  });

  it('bobOffset 落在 ±amplitude 内', () => {
    for (let i = 0; i < 20; i += 1) {
      const state: PlayerState = { x: 0, z: 0, vx: 0, vz: 0, bob: i * 0.7, stamina: 1, crouching: false, mode: 'idle', exhausted: false, actualSpeed: 0 };
      expect(Math.abs(bobOffset(state))).toBeLessThanOrEqual(0.035 + 1e-9);
    }
  });
});
