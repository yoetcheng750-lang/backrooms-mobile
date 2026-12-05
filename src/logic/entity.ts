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
}

export const DEFAULT_ENTITY: EntityConfig = {
  patrolSpeed: 1.15,
  chaseSpeed: 3.35,
  sightRadius: 16,
  hearingRadius: 22,
  grabRadius: 1.05,
  alertDecay: 0.4,
  investigateThreshold: 0.35,
  chaseThreshold: 0.9,
  repathInterval: 0.35,
};

export interface EntityState {
  x: number;
  z: number;
  /** 朝向（弧度），渲染层用来摆放模型 */
  yaw: number;
  mode: EntityMode;
  path: GridPoint[];
  pathIndex: number;
  /** 警觉度 0..1 */
  alert: number;
  /** 最后一次感知到玩家的位置 */
  lastKnown: { x: number; z: number } | null;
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
  // 没给出生格就用地图的 spawn（越界/墙体时退回 1,1）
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

/** 从当前格向外随机挑一个可达目标格，用于闲逛。 */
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

export function stepEntity(
  grid: MazeGrid,
  state: EntityState,
  player: { x: number; z: number },
  /** 0 = 静止，0.4 = 走路，1 = 跑动 */
  playerLoudness: number,
  dt: number,
  config: EntityConfig = DEFAULT_ENTITY,
): StepInfo {
  const distance = Math.hypot(player.x - state.x, player.z - state.z);
  const selfCell = entityCell(state);
  const playerCell: GridPoint = {
    x: Math.floor(player.x / CELL_SIZE_METERS),
    y: Math.floor(player.z / CELL_SIZE_METERS),
  };

  const sees =
    distance <= config.sightRadius &&
    hasLineOfSight(grid, selfCell, playerCell);

  const hears =
    playerLoudness > 0.01 &&
    distance <= config.hearingRadius * Math.min(1, 0.35 + playerLoudness);

  // ---- 警觉度 ----
  if (sees) {
    state.alert = Math.min(1, state.alert + dt * 2.2);
    state.lastKnown = { x: player.x, z: player.z };
  } else if (hears) {
    state.alert = Math.min(1, state.alert + dt * 0.9 * playerLoudness);
    state.lastKnown = { x: player.x, z: player.z };
  } else {
    state.alert = Math.max(0, state.alert - dt * config.alertDecay);
  }

  // ---- 状态机 ----
  if (distance <= config.grabRadius && (sees || state.mode === 'chase')) {
    state.mode = 'grab';
    state.grabbed = true;
    return { mode: state.mode, distance, grabbed: true };
  }

  if (state.alert >= config.chaseThreshold && sees) state.mode = 'chase';
  else if (state.mode !== 'chase' && state.alert >= config.investigateThreshold) {
    state.mode = 'investigate';
  } else if (state.mode === 'chase' && state.alert < config.investigateThreshold * 0.6) {
    state.mode = 'patrol';
    state.lastKnown = null;
  } else if (state.alert <= 0 && state.mode === 'investigate') {
    state.mode = 'patrol';
    state.lastKnown = null;
  }

  // ---- 规划路径 ----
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
      const random = lcg(state.seed + (state.repel | 0) * 7919);
      const target = pickPatrolTarget(grid, selfCell, random);
      if (target) {
        state.path = findPath(grid, selfCell, target);
        state.pathIndex = 0;
      }
    }
  }

  const speed = state.mode === 'chase' ? config.chaseSpeed : config.patrolSpeed;
  followPath(state, speed, dt);

  return { mode: state.mode, distance, grabbed: state.grabbed };
}
