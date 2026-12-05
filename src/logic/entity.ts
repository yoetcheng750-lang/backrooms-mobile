import { HEARING_THRESHOLD, hears, type SoundEvent } from './hearing';
import { CELL_SIZE_METERS, findPath, isWalkable, type GridPoint, type MazeGrid } from './maze';

export type EntityMode = 'dormant' | 'patrol' | 'investigate' | 'chase' | 'grab';

export interface EntityConfig {
  readonly patrolSpeed: number;
  readonly chaseSpeed: number;
  readonly sightRadius: number;
  readonly hearingRadius: number;
  readonly grabRadius: number;
  readonly alertDecay: number;
  readonly investigateThreshold: number;
  readonly chaseThreshold: number;
  readonly repathInterval: number;
  /** 失去视线后还继续追多久（秒） */
  readonly memoryTime: number;
  /** 多近改成直线扑过来 */
  readonly directPursuitRange: number;
}

export const DEFAULT_ENTITY: EntityConfig = {
  patrolSpeed: 1.3,
  // 玩家冲刺 5.0，它必须更快一点才追得上
  chaseSpeed: 5.35,
  sightRadius: 20,
  hearingRadius: 24,
  grabRadius: 1.5,
  alertDecay: 0.28,
  investigateThreshold: 0.35,
  chaseThreshold: 0.85,
  repathInterval: 0.32,
  memoryTime: 4.5,
  directPursuitRange: 15,
};

export interface EntityState {
  x: number;
  z: number;
  /** 朝向（弧度） */
  yaw: number;
  mode: EntityMode;
  path: GridPoint[];
  pathIndex: number;
  /** 警觉度 0..1 */
  alert: number;
  /** 最后一次感知到玩家的位置 */
  lastKnown: { x: number; z: number } | null;
  /** 还剩多少秒记得玩家 */
  memory: number;
  repel: number;
  grabbed: boolean;
  seed: number;
}

export interface StepInfo {
  readonly mode: EntityMode;
  readonly distance: number;
  readonly grabbed: boolean;
}

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

export function entityCell(state: EntityState): GridPoint {
  return {
    x: Math.floor(state.x / CELL_SIZE_METERS),
    y: Math.floor(state.z / CELL_SIZE_METERS),
  };
}

function cellWorld(gx: number, gy: number): { x: number; z: number } {
  return { x: (gx + 0.5) * CELL_SIZE_METERS, z: (gy + 0.5) * CELL_SIZE_METERS };
}

export function createEntity(grid: MazeGrid, at?: GridPoint, seed = 1): EntityState {
  const fallback = isWalkable(grid, grid.spawn.x, grid.spawn.y) ? grid.spawn : { x: 1, y: 1 };
  const cell = at ?? fallback;
  const { x, z } = cellWorld(cell.x, cell.y);
  return {
    x,
    z,
    yaw: 0,
    mode: 'patrol',
    path: [],
    pathIndex: 0,
    alert: 0,
    lastKnown: null,
    memory: 0,
    repel: 0,
    grabbed: false,
    seed: seed >>> 0,
  };
}

/** 网格上的视线检查：格子级 Bresenham，中间被墙挡就看不见。 */
export function hasLineOfSight(grid: MazeGrid, a: GridPoint, b: GridPoint): boolean {
  let x0 = a.x;
  let y0 = a.y;
  const x1 = b.x;
  const y1 = b.y;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  for (let guard = 0; guard < 4096; guard += 1) {
    if (x0 === x1 && y0 === y1) return true;
    if (!isWalkable(grid, x0, y0)) return false;

    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
  }
  return false;
}

function pickPatrolTarget(grid: MazeGrid, from: GridPoint, random: () => number): GridPoint | null {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const gx = Math.floor(random() * grid.w);
    const gy = Math.floor(random() * grid.h);
    if (!isWalkable(grid, gx, gy)) continue;
    const dist = Math.abs(gx - from.x) + Math.abs(gy - from.y);
    if (dist < 6 || dist > 26) continue;
    return { x: gx, y: gy };
  }
  return null;
}

function followPath(state: EntityState, speed: number, dt: number): void {
  if (state.pathIndex >= state.path.length) return;

  let remaining = speed * dt;
  while (remaining > 0 && state.pathIndex < state.path.length) {
    const node = state.path[state.pathIndex]!;
    const target = cellWorld(node.x, node.y);
    const dx = target.x - state.x;
    const dz = target.z - state.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 1e-4) {
      state.pathIndex += 1;
      continue;
    }

    state.yaw = Math.atan2(dz, dx);

    if (remaining >= dist) {
      state.x = target.x;
      state.z = target.z;
      remaining -= dist;
      state.pathIndex += 1;
    } else {
      state.x += (dx / dist) * remaining;
      state.z += (dz / dist) * remaining;
      remaining = 0;
    }
  }

  if (state.pathIndex >= state.path.length) {
    state.path = [];
    state.pathIndex = 0;
  }
}

/**
 * 看见人之后的直线扑击：不走格子中心，直接朝玩家位置推进。
 * 只有在目标格确实可通行时才采用，否则退回 A*。
 */
function pursueDirect(
  grid: MazeGrid,
  state: EntityState,
  player: { x: number; z: number },
  speed: number,
  dt: number,
): boolean {
  const dx = player.x - state.x;
  const dz = player.z - state.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-4) return false;

  const step = Math.min(speed * dt, dist);
  const nx = state.x + (dx / dist) * step;
  const nz = state.z + (dz / dist) * step;

  // 中途点也要检查，避免贴着墙角时一步跨进墙里
  const midX = state.x + (dx / dist) * step * 0.5;
  const midZ = state.z + (dz / dist) * step * 0.5;
  const midCell = {
    x: Math.floor(midX / CELL_SIZE_METERS),
    y: Math.floor(midZ / CELL_SIZE_METERS),
  };
  const cell = {
    x: Math.floor(nx / CELL_SIZE_METERS),
    y: Math.floor(nz / CELL_SIZE_METERS),
  };

  if (!isWalkable(grid, midCell.x, midCell.y) || !isWalkable(grid, cell.x, cell.y)) return false;

  state.x = nx;
  state.z = nz;
  state.yaw = Math.atan2(dz, dx);
  return true;
}

export function stepEntity(
  grid: MazeGrid,
  state: EntityState,
  player: { x: number; z: number },
  /** 0 = 静止，0.4 = 走路，1 = 跑动 */
  playerLoudness: number,
  dt: number,
  config: EntityConfig = DEFAULT_ENTITY,
  /** 可选：额外的声音事件（开关、门、总闸等），会一并参与听觉判定 */
  extraSounds: readonly SoundEvent[] = [],
): StepInfo {
  const distance = Math.hypot(player.x - state.x, player.z - state.z);
  const selfCell = entityCell(state);
  const playerCell: GridPoint = {
    x: Math.floor(player.x / CELL_SIZE_METERS),
    y: Math.floor(player.z / CELL_SIZE_METERS),
  };

  const sees = distance <= config.sightRadius && hasLineOfSight(grid, selfCell, playerCell);

  // 听觉：脚步声 + 额外声源，都要经过墙体衰减
  let heardStrength = 0;
  let heardAt: { x: number; z: number } | null = null;

  if (playerLoudness > 0.01) {
    const result = hears(
      grid,
      { x: player.x, z: player.z, kind: 'step', intensity: playerLoudness },
      state.x,
      state.z,
      Math.round(dt * 1000),
    );
    if (result.strength > HEARING_THRESHOLD && result.distance <= config.hearingRadius) {
      heardStrength = result.strength;
      heardAt = result.perceived;
    }
  }

  for (const sound of extraSounds) {
    const result = hears(grid, sound, state.x, state.z, Math.round(dt * 1000) + 7);
    if (result.strength > heardStrength && result.distance <= config.hearingRadius) {
      heardStrength = result.strength;
      heardAt = result.perceived;
    }
  }

  const hearsSomething = heardAt !== null && heardStrength > HEARING_THRESHOLD;

  // ---- 感知与记忆 ----
  if (sees) {
    state.alert = Math.min(1, state.alert + dt * 3.2);
    state.lastKnown = { x: player.x, z: player.z };
    state.memory = config.memoryTime;
  } else if (hearsSomething && heardAt) {
    // 声音只引来查看，不建立长期记忆；定位是模糊的
    state.alert = Math.min(1, state.alert + dt * 1.6 * heardStrength);
    state.lastKnown = heardAt;
  } else {
    state.alert = Math.max(0, state.alert - dt * config.alertDecay);
  }

  if (state.memory > 0) state.memory = Math.max(0, state.memory - dt);

  // ---- 抓取判定 ----
  if (distance <= config.grabRadius) {
    state.mode = 'grab';
    state.grabbed = true;
    return { mode: state.mode, distance, grabbed: true };
  }

  // ---- 状态机 ----
  if (state.memory > 0 || (sees && state.alert >= config.chaseThreshold)) {
    state.mode = 'chase';
  } else if (state.alert >= config.investigateThreshold) {
    state.mode = 'investigate';
  } else {
    state.mode = 'patrol';
    if (state.alert <= 0) state.lastKnown = null;
  }

  const speed = state.mode === 'chase' ? config.chaseSpeed : config.patrolSpeed;

  // 近身且有视线：直接扑，不再绕格子中心
  if (state.mode === 'chase' && sees && distance < config.directPursuitRange) {
    if (pursueDirect(grid, state, player, speed, dt)) {
      return { mode: state.mode, distance, grabbed: state.grabbed };
    }
  }

  // ---- 路径规划 ----
  state.repel -= dt;
  const needPath = state.path.length === 0 || state.repel <= 0;

  if (needPath) {
    state.repel = state.mode === 'chase' ? config.repathInterval : 1.6;

    if (state.mode === 'chase' || state.mode === 'investigate') {
      const goal = state.lastKnown
        ? {
            x: Math.floor(state.lastKnown.x / CELL_SIZE_METERS),
            y: Math.floor(state.lastKnown.z / CELL_SIZE_METERS),
          }
        : null;
      if (goal && isWalkable(grid, goal.x, goal.y)) {
        state.path = findPath(grid, selfCell, goal);
        state.pathIndex = 0;
      }
    } else {
      const random = lcg((state.seed + state.repel * 100) | 0);
      const target = pickPatrolTarget(grid, selfCell, random);
      if (target) {
        state.path = findPath(grid, selfCell, target);
        state.pathIndex = 0;
      }
    }
  }

  followPath(state, speed, dt);

  return { mode: state.mode, distance, grabbed: state.grabbed };
}
