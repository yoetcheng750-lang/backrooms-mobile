import { CELL_SIZE_METERS } from './maze';
import type { GridPoint, MazeGrid } from './maze';

/** 玩家碰撞体半径（米）。后室走廊 3 米宽，0.3 米够过门。 */
export const PLAYER_RADIUS = 0.3;

export type MoveMode = 'idle' | 'walk' | 'jog' | 'run' | 'crouch';

export interface PlayerConfig {
  readonly radius: number;
  readonly walkSpeed: number;
  readonly jogSpeed: number;
  readonly runSpeed: number;
  readonly crouchSpeed: number;
  readonly accel: number;
  readonly friction: number;
  readonly bobRate: number;
  /** 跑动消耗 / 快走消耗 / 走路恢复 / 静止恢复 */
  readonly staminaRun: number;
  readonly staminaJog: number;
  readonly staminaWalkRegen: number;
  readonly staminaIdleRegen: number;
  /** 体力耗尽后强制降档的秒数 */
  readonly fatigueLock: number;
}

export const DEFAULT_PLAYER_CONFIG: PlayerConfig = {
  radius: PLAYER_RADIUS,
  walkSpeed: 2.4,
  jogSpeed: 3.6,
  runSpeed: 5.4,
  crouchSpeed: 1.7,
  accel: 42,
  friction: 14,
  bobRate: 2.4,
  staminaRun: 0.155,
  staminaJog: 0.035,
  staminaWalkRegen: 0.1,
  staminaIdleRegen: 0.28,
  fatigueLock: 2,
};

export interface PlayerInput {
  /** 1 = 前，-1 = 后 */
  readonly forward: number;
  /** 1 = 右，-1 = 左 */
  readonly strafe: number;
  /** 朝向（弧度，0 = +X，逆时针） */
  readonly yaw: number;
  readonly sprint: boolean;
  readonly crouch?: boolean;
  /** 被实体追逐时不消耗体力（逃命不惩罚） */
  readonly freeRun?: boolean;
}

export interface PlayerState {
  /** 世界坐标（米），玩家中心点 */
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** 头部晃动的相位（供渲染层算 bob） */
  bob: number;
  /** 体力 0..1，跑动消耗、停下恢复 */
  stamina: number;
  /** 是否蹲着（更慢、更矮、更安静） */
  crouching: boolean;
  /** 当前移动档位，渲染层与音效用它 */
  mode: MoveMode;
  /** 体力耗尽后的强制降档剩余秒数 */
  fatigue: number;
}

export interface StepResult {
  readonly hitX: boolean;
  readonly hitZ: boolean;
  readonly speed: number;
}

/** 单步最大时长，超过就拆子步，防止低帧率穿墙。 */
const MAX_SUBSTEP = 1 / 90;
const SOLVER_ITERATIONS = 4;

export interface CellRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** 格子 → 世界矩形（含 [gx, gx+1) 的完整 3×3 米地块）。 */
export function cellRect(gx: number, gy: number): CellRect {
  const minX = gx * CELL_SIZE_METERS;
  const minZ = gy * CELL_SIZE_METERS;
  return { minX, maxX: minX + CELL_SIZE_METERS, minZ, maxZ: minZ + CELL_SIZE_METERS };
}

/** 世界坐标 → 格子坐标 */
export function worldToCell(x: number, z: number): GridPoint {
  return { x: Math.floor(x / CELL_SIZE_METERS), y: Math.floor(z / CELL_SIZE_METERS) };
}

/** 格子中心 → 世界坐标 */
export function cellCenter(gx: number, gy: number): { x: number; z: number } {
  return {
    x: (gx + 0.5) * CELL_SIZE_METERS,
    z: (gy + 0.5) * CELL_SIZE_METERS,
  };
}

export function createPlayer(grid: MazeGrid, at?: GridPoint): PlayerState {
  const cell = at ?? grid.spawn;
  const { x, z } = cellCenter(cell.x, cell.y);
  return { x, z, vx: 0, vz: 0, bob: 0, stamina: 1, crouching: false, mode: 'idle', fatigue: 0 };
}

function isSolid(grid: MazeGrid, gx: number, gy: number): boolean {
  if (gx < 0 || gy < 0 || gx >= grid.w || gy >= grid.h) return true;
  return grid.cells[gy * grid.w + gx] !== 1;
}

/**
 * 把圆推出所有相邻墙块。返回是否发生了推动。
 * 圆心落在墙块内部时，沿最小穿透轴弹出。
 */
function resolveCircle(
  grid: MazeGrid,
  state: PlayerState,
  radius: number,
): { hitX: boolean; hitZ: boolean } {
  let hitX = false;
  let hitZ = false;
  const reach = Math.ceil(radius / CELL_SIZE_METERS) + 1;
  const cx = Math.floor(state.x / CELL_SIZE_METERS);
  const cz = Math.floor(state.z / CELL_SIZE_METERS);

  for (let iter = 0; iter < SOLVER_ITERATIONS; iter += 1) {
    let moved = false;

    for (let gy = cz - reach; gy <= cz + reach; gy += 1) {
      for (let gx = cx - reach; gx <= cx + reach; gx += 1) {
        if (!isSolid(grid, gx, gy)) continue;

        const rect = cellRect(gx, gy);
        const nearestX = Math.max(rect.minX, Math.min(state.x, rect.maxX));
        const nearestZ = Math.max(rect.minZ, Math.min(state.z, rect.maxZ));
        let dx = state.x - nearestX;
        let dz = state.z - nearestZ;
        const dist2 = dx * dx + dz * dz;

        if (dist2 > radius * radius) continue;

        if (dist2 > 1e-9) {
          const dist = Math.sqrt(dist2);
          const push = radius - dist;
          state.x += (dx / dist) * push;
          state.z += (dz / dist) * push;
          if (Math.abs(dx / dist) > Math.abs(dz / dist)) hitX = true;
          else hitZ = true;
        } else {
          // 圆心陷在墙里：朝最近的边推开
          const toLeft = state.x - rect.minX;
          const toRight = rect.maxX - state.x;
          const toTop = state.z - rect.minZ;
          const toBottom = rect.maxZ - state.z;
          const min = Math.min(toLeft, toRight, toTop, toBottom);

          if (min === toLeft) {
            state.x = rect.minX - radius;
            hitX = true;
          } else if (min === toRight) {
            state.x = rect.maxX + radius;
            hitX = true;
          } else if (min === toTop) {
            state.z = rect.minZ - radius;
            hitZ = true;
          } else {
            state.z = rect.maxZ + radius;
            hitZ = true;
          }
        }

        moved = true;
      }
    }

    if (!moved) break;
  }

  return { hitX, hitZ };
}

/**
 * 推进一帧。分轴求解：先 X 后 Z，天然得到贴墙滑行。
 * 纯函数式地修改传入的 state（避免每帧分配对象）。
 */
export function stepPlayer(
  grid: MazeGrid,
  state: PlayerState,
  input: PlayerInput,
  dt: number,
  config: PlayerConfig = DEFAULT_PLAYER_CONFIG,
): StepResult {
  let hitX = false;
  let hitZ = false;

  if (!(dt > 0)) return { hitX, hitZ, speed: Math.hypot(state.vx, state.vz) };

  const steps = Math.min(12, Math.max(1, Math.ceil(dt / MAX_SUBSTEP)));
  const sub = dt / steps;

  // 输入方向（yaw = 0 面向 +X）
  let wishX = 0;
  let wishZ = 0;
  const len = Math.hypot(input.forward, input.strafe);
  if (len > 1e-6) {
    const f = input.forward / len;
    const s = input.strafe / len;
    const sin = Math.sin(input.yaw);
    const cos = Math.cos(input.yaw);
    wishX = f * cos - s * sin;
    wishZ = f * sin + s * cos;
  }

  // 摇杆幅度决定档位：轻推走、推满跑
  const magnitude = Math.min(1, Math.hypot(input.forward, input.strafe));
  const wantsRun = (input.sprint || magnitude >= 0.85) && !input.crouch;
  const canRun = state.stamina > 0.02 && state.fatigue <= 0;

  let mode: MoveMode;
  let target: number;
  if (input.crouch) {
    mode = 'crouch';
    target = config.crouchSpeed;
  } else if (magnitude < 0.12) {
    mode = 'idle';
    target = 0;
  } else if (wantsRun && canRun) {
    mode = 'run';
    target = config.runSpeed;
  } else if (magnitude >= 0.55) {
    mode = 'jog';
    target = config.jogSpeed;
  } else {
    mode = 'walk';
    target = config.walkSpeed;
  }

  state.mode = mode;
  state.crouching = mode === 'crouch';

  // 体力：跑掉、快走微掉、走和站回；耗尽强制降档
  // 被追逐时（freeRun）不掉体力：逃命不该被惩罚
  state.fatigue = Math.max(0, state.fatigue - dt);
  if (state.fatigue > 0 && input.freeRun) state.fatigue = 0;
  if (mode === 'run' && !input.freeRun) {
    state.stamina -= config.staminaRun * dt;
    if (state.stamina <= 0) {
      state.stamina = 0;
      state.fatigue = config.fatigueLock;
    }
  } else if (mode === 'jog') {
    state.stamina -= config.staminaJog * dt;
  } else if (mode === 'walk') {
    state.stamina += config.staminaWalkRegen * dt;
  } else {
    state.stamina += config.staminaIdleRegen * dt;
  }
  state.stamina = Math.max(0, Math.min(1, state.stamina));
  // 回到 30% 才能再跑
  if (state.fatigue > 0 && state.stamina >= 0.3) state.fatigue = 0;


  for (let i = 0; i < steps; i += 1) {
    if (len > 1e-6) {
      const desiredX = wishX * target;
      const desiredZ = wishZ * target;
      const maxDelta = config.accel * sub;
      const dvx = desiredX - state.vx;
      const dvz = desiredZ - state.vz;
      const dvLen = Math.hypot(dvx, dvz);
      if (dvLen <= maxDelta) {
        state.vx = desiredX;
        state.vz = desiredZ;
      } else {
        state.vx += (dvx / dvLen) * maxDelta;
        state.vz += (dvz / dvLen) * maxDelta;
      }
    } else {
      const speed = Math.hypot(state.vx, state.vz);
      if (speed > 1e-6) {
        const drop = Math.min(speed, config.friction * sub);
        const scale = (speed - drop) / speed;
        state.vx *= scale;
        state.vz *= scale;
      } else {
        state.vx = 0;
        state.vz = 0;
      }
    }

    // X 轴
    state.x += state.vx * sub;
    const resolvedX = resolveCircle(grid, state, config.radius);
    if (resolvedX.hitX) {
      state.vx = 0;
      hitX = true;
    }

    // Z 轴
    state.z += state.vz * sub;
    const resolvedZ = resolveCircle(grid, state, config.radius);
    if (resolvedZ.hitZ) {
      state.vz = 0;
      hitZ = true;
    }

    const speed = Math.hypot(state.vx, state.vz);
    state.bob += speed * sub * config.bobRate;
  }

  return { hitX, hitZ, speed: Math.hypot(state.vx, state.vz) };
}

/** 头部上下晃动的偏移（米），渲染层直接加到相机高度上。 */
export function bobOffset(state: PlayerState, amplitude = 0.035): number {
  return Math.sin(state.bob) * amplitude;
}
