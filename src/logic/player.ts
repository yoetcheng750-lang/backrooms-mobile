import { CELL_SIZE_METERS } from './maze';
import type { GridPoint, MazeGrid } from './maze';

export const CHOCOLATE_SECONDS = 12;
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
  /**
   * 体力速率配置值。实际每秒变化量是这个数再乘 STAMINA_RATE_SCALE（0.5），
   * 即 staminaRun=0.155 时实际每秒掉 7.75%。
   */
  readonly staminaRun: number;
  readonly staminaJogRegen: number;
  readonly staminaWalkRegen: number;
  readonly staminaIdleRegen: number;
  /** 耗尽后解锁奔跑所需的体力比例。 */
  readonly staminaRunResume: number;
}

/** 上帝模式飞行的垂直速度（米/秒） */
const FLY_SPEED = 9;

/** 体力配置值到实际每秒速率的换算系数（见 staminaRun 注释）。 */
const STAMINA_RATE_SCALE = 0.5;

export const DEFAULT_PLAYER_CONFIG: PlayerConfig = {
  radius: PLAYER_RADIUS,
  walkSpeed: 2.4,
  jogSpeed: 3.6,
  runSpeed: 5.4,
  crouchSpeed: 1.7,
  accel: 42,
  friction: 14,
  bobRate: 2.4,
  // 消耗速率降到 1/1.5，等效体力总量 +50%（满体力冲刺从 12.9 秒延长到 19.3 秒）
  staminaRun: 0.1033,
  staminaJogRegen: 0.06,
  staminaWalkRegen: 0.1,
  staminaIdleRegen: 0.28,
  staminaRunResume: 0.3,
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
  /** 开发者·上帝模式：跳过墙体碰撞，可以穿过走廊与房间的墙 */
  readonly noclip?: boolean;
  /** 飞行升降：1 = 上升，-1 = 下降，0 = 悬停（上帝模式开启时才生效） */
  readonly lift?: number;
}

export interface PlayerState {
  chocolate?: number;
  /** 世界坐标（米），玩家中心点 */
  x: number;
  z: number;
  /** 上帝模式飞行高度（米，相对地面 0）：非 0 时相机抬到该高度，且不做地面吸附 */
  flyY?: number;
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
  /** 是否处于体力耗尽锁，达到恢复阈值才解除。 */
  exhausted: boolean;
  /** 碰撞处理后的实际移动速度（米/秒）。 */
  actualSpeed: number;
}

export interface StepResult {
  readonly hitX: boolean;
  readonly hitZ: boolean;
  readonly speed: number;
}

/** 单步最大时长，超过就拆子步，防止低帧率穿墙。 */
const MAX_SUBSTEP = 1 / 90;
const MAX_PLAYER_FRAME = 0.25;
const SOLVER_ITERATIONS = 4;
const MOVE_DEADZONE = 0.12;
const JOG_INPUT = 0.55;
const MOVING_SPEED = 0.05;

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
  return { x, z, vx: 0, vz: 0, bob: 0, stamina: 1, crouching: false, mode: 'idle', exhausted: false, actualSpeed: 0 };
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
  const radiusSquared = radius * radius;

  for (let iter = 0; iter < SOLVER_ITERATIONS; iter += 1) {
    let moved = false;
    const minX = Math.floor((state.x - radius) / CELL_SIZE_METERS);
    const maxX = Math.floor((state.x + radius) / CELL_SIZE_METERS);
    const minZ = Math.floor((state.z - radius) / CELL_SIZE_METERS);
    const maxZ = Math.floor((state.z + radius) / CELL_SIZE_METERS);

    for (let gy = minZ; gy <= maxZ; gy += 1) {
      for (let gx = minX; gx <= maxX; gx += 1) {
        if (!isSolid(grid, gx, gy)) continue;

        const rect = cellRect(gx, gy);
        const nearestX = Math.max(rect.minX, Math.min(state.x, rect.maxX));
        const nearestZ = Math.max(rect.minZ, Math.min(state.z, rect.maxZ));
        const dx = state.x - nearestX;
        const dz = state.z - nearestZ;
        const dist2 = dx * dx + dz * dz;

        if (dist2 >= radiusSquared) continue;

        if (dist2 > 1e-9) {
          const dist = Math.sqrt(dist2);
          const push = radius - dist;
          if (push <= 1e-9) continue;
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

  if (!Number.isFinite(dt) || dt <= 0) return { hitX, hitZ, speed: state.actualSpeed };

  const noclipNow = input.noclip === true;
  const elapsed = Math.min(dt, MAX_PLAYER_FRAME);
  const steps = Math.ceil(elapsed / MAX_SUBSTEP);
  const sub = elapsed / steps;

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

  const magnitude = Math.min(1, len);
  const hasMovement = magnitude >= MOVE_DEADZONE;
  const walking = magnitude < JOG_INPUT;
  const throttle = Math.max(0, (magnitude - MOVE_DEADZONE) / (1 - MOVE_DEADZONE));
  const ordinarySpeed = walking
    ? config.walkSpeed * (magnitude - MOVE_DEADZONE) / (JOG_INPUT - MOVE_DEADZONE)
    : config.walkSpeed + (config.jogSpeed - config.walkSpeed) * (magnitude - JOG_INPUT) / (1 - JOG_INPUT);
  const regularMode: MoveMode = input.crouch ? 'crouch' : !hasMovement ? 'idle' : walking ? 'walk' : 'jog';
  const regularSpeed = !hasMovement ? 0 : input.crouch ? config.crouchSpeed * throttle : ordinarySpeed;

  let distance = 0;
  if (state.stamina <= 0) state.exhausted = true;
  state.crouching = !!input.crouch;
  for (let i = 0; i < steps; i += 1) {
    if (state.exhausted && state.stamina >= config.staminaRunResume) state.exhausted = false;
    const running = input.sprint && hasMovement && !input.crouch && !state.exhausted && state.stamina > 0;
    state.mode = running ? 'run' : regularMode;
    const fueled = (state.chocolate ?? 0) > 0;
    const target = (running ? config.runSpeed : regularSpeed) * (fueled ? 1.1 : 1);
    if (fueled) state.chocolate = Math.max(0, state.chocolate! - sub);
    const beforeX = state.x;
    const beforeZ = state.z;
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

    // 先记录可由玩家推动的距离，排除读档纠正初始穿模造成的位移。
    const intendedDistance = Math.hypot(state.vx, state.vz) * sub;
    // 上帝模式直接位移，不做圆形墙体解算
    // X 轴
    state.x += state.vx * sub;
    if (!noclipNow) {
      const resolvedX = resolveCircle(grid, state, config.radius);
      if (resolvedX.hitX) {
        state.vx = 0;
        hitX = true;
      }
    }

    // Z 轴
    state.z += state.vz * sub;
    if (!noclipNow) {
      const resolvedZ = resolveCircle(grid, state, config.radius);
      if (resolvedZ.hitZ) {
        state.vz = 0;
        hitZ = true;
      }
    }

    const moved = Math.min(intendedDistance, Math.hypot(state.x - beforeX, state.z - beforeZ));
    distance += moved;
    // bob 是累计步态相位：停下后冻结在原值是刻意设计（画面静止、偏移固定，
    // 玩家察觉不到）。若改成停下归零会与「静止时不变」的测试契约冲突，
    // 且会让相机在每次停步时产生一次可见的回落。
    state.bob += moved * config.bobRate;
    if (running && moved > MOVING_SPEED * sub) {
      state.stamina = Math.max(0, state.stamina - config.staminaRun * STAMINA_RATE_SCALE * sub * (fueled ? 2 / 3 : 1));
      if (state.stamina === 0) {
        state.exhausted = true;
        state.mode = regularMode;
      }
    } else {
      const regen = moved <= MOVING_SPEED * sub || regularMode === 'idle' || regularMode === 'crouch'
        ? config.staminaIdleRegen
        : walking ? config.staminaWalkRegen : config.staminaJogRegen;
      state.stamina = Math.min(1, state.stamina + regen * STAMINA_RATE_SCALE * sub);
    }
  }

  // 上帝模式飞行：只在 noclip 下生效，松开立刻停住（不保留惯性，避免飞上去下不来）。
  if (noclipNow) {
    // lift 必须做有限性检查：NaN 会一路污染到相机 y，整屏黑掉且再也落不下来。
    const rawLift = input.lift ?? 0;
    const lift = Number.isFinite(rawLift) ? Math.max(-1, Math.min(1, rawLift)) : 0;
    if (lift !== 0) {
      const base = Number.isFinite(state.flyY) ? state.flyY! : 0;
      // 上限 220 米、下限 -60 米：够飞到天上和地下，又不会飞进数值深渊
      state.flyY = Math.max(-60, Math.min(220, base + lift * FLY_SPEED * elapsed));
    }
  } else if (state.flyY) {
    // 关掉上帝模式时不要瞬间落地：平滑降回地面。
    // 速度随高度递增（越高降得越快），避免在 200 米高空关模式要等十几秒才落地。
    const height = Math.abs(state.flyY);
    const drop = Math.max(FLY_SPEED * 2, height * 2.2) * elapsed;
    if (height <= drop) state.flyY = 0;
    else state.flyY -= Math.sign(state.flyY) * drop;
  }

  state.actualSpeed = distance / elapsed;
  return { hitX, hitZ, speed: state.actualSpeed };
}

/** 头部上下晃动的偏移（米），渲染层直接加到相机高度上。 */
export function bobOffset(state: PlayerState, amplitude = 0.035): number {
  return Math.sin(state.bob) * amplitude;
}
