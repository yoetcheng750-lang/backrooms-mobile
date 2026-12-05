import { CELL_SIZE_METERS } from './maze';
import type { GridPoint, MazeGrid } from './maze';

/** 玩家碰撞体半径（米）。后室走廊 3 米宽，0.3 米够过门。 */
export const PLAYER_RADIUS = 0.3;

export interface PlayerConfig {
  readonly radius: number;
  readonly walkSpeed: number;
  readonly sprintSpeed: number;
  readonly crouchSpeed: number;
  readonly accel: number;
  readonly friction: number;
  readonly bobRate: number;
  /** 每秒消耗的体力（跑动时） */
  readonly staminaDrain: number;
  /** 每秒恢复的体力（不跑时） */
  readonly staminaRegen: number;
}

export const DEFAULT_PLAYER_CONFIG: PlayerConfig = {
  radius: PLAYER_RADIUS,
  walkSpeed: 3.2,
  sprintSpeed: 5.0,
  crouchSpeed: 1.7,
  accel: 42,
  friction: 14,
  bobRate: 2.4,
  staminaDrain: 0.24,
  staminaRegen: 0.16,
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
  return { x, z, vx: 0, vz: 0, bob: 0, stamina: 1, crouching: false };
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

  const wantsSprint = input.sprint && state.stamina > 0.02 && !input.crouch;
  state.crouching = input.crouch === true && !wantsSprint;

  const target = state.crouching
    ? config.crouchSpeed
    : wantsSprint
      ? config.sprintSpeed
      : config.walkSpeed;

  // 体力：跑动掉、停下回
  if (wantsSprint && (state.vx * state.vx + state.vz * state.vz) > 1) {
    state.stamina = Math.max(0, state.stamina - config.staminaDrain * dt);
  } else {
    state.stamina = Math.min(1, state.stamina + config.staminaRegen * dt);
  }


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
