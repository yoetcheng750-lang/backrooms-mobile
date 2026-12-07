import { GAME_CONFIG } from '../config';
import { HEARING_THRESHOLD, hears, type SoundEvent } from './hearing';
import { CELL_SIZE_METERS, findPath, isWalkable, isWalkableSegment, neighbors, type GridPoint, type MazeGrid } from './maze';

export type EntityKind = 'bacteria' | 'wanderer' | 'hound' | 'skinstealer';

export type EntityMode = 'dormant' | 'patrol' | 'investigate' | 'chase' | 'grab' | 'search';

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
  patrolSpeed: GAME_CONFIG.entity.patrolSpeed,
  chaseSpeed: GAME_CONFIG.entity.chaseSpeed,
  sightRadius: GAME_CONFIG.entity.sightRadius,
  hearingRadius: GAME_CONFIG.entity.hearingRadius,
  grabRadius: GAME_CONFIG.entity.grabRadius,
  alertDecay: GAME_CONFIG.entity.alertDecay,
  investigateThreshold: GAME_CONFIG.entity.investigateThreshold,
  chaseThreshold: GAME_CONFIG.entity.chaseThreshold,
  repathInterval: GAME_CONFIG.entity.repathInterval,
  memoryTime: GAME_CONFIG.entity.memoryTime,
  directPursuitRange: GAME_CONFIG.entity.directPursuitRange,
};

const HOUND_ENTITY: EntityConfig = Object.freeze({ ...DEFAULT_ENTITY, ...GAME_CONFIG.entity.hound });
const SKINSTEALER_LIT: EntityConfig = Object.freeze({
  ...DEFAULT_ENTITY,
  hearingRadius: GAME_CONFIG.entity.skinstealer.hearingRadius,
  sightRadius: GAME_CONFIG.entity.skinstealer.sightRadiusLit,
  memoryTime: GAME_CONFIG.entity.skinstealer.memoryTime,
});
const SKINSTEALER_DARK: EntityConfig = Object.freeze({
  ...DEFAULT_ENTITY,
  hearingRadius: GAME_CONFIG.entity.skinstealer.hearingRadius,
  sightRadius: GAME_CONFIG.entity.skinstealer.sightRadiusDark,
  memoryTime: GAME_CONFIG.entity.skinstealer.memoryTime,
});

/**
 * 返回共享的只读配置，避免每帧为实体模拟创建对象。
 *
 * 难度非标准时返回对应的预生成变体（模块加载时算好，运行时零分配）。
 */
/**
 * 难度按**倍率**调整，不是绝对值。
 * 用绝对值会把 hound 与 skinstealer 的差异抹平（它们本来速度、视野、听觉各不相同），
 * 倍率则保留相对手感，只在整体上收紧或放宽。
 */
export interface EntityTuning {
  readonly speedScale: number;
  readonly senseScale: number;
}

const DIFFICULTY_CACHE = new Map<string, EntityConfig>();

function scaled(kind: EntityKind, lit: boolean, base: EntityConfig, tuning: EntityTuning): EntityConfig {
  const key = `${kind}|${lit ? 1 : 0}|${tuning.speedScale}|${tuning.senseScale}`;
  const cached = DIFFICULTY_CACHE.get(key);
  if (cached) return cached;
  const next: EntityConfig = Object.freeze({
    ...base,
    patrolSpeed: base.patrolSpeed * tuning.speedScale,
    chaseSpeed: base.chaseSpeed * tuning.speedScale,
    // 窃皮者的明暗差异是通过两个不同的 base 配置（LIT / DARK）各带不同
    // sightRadius 实现的，这里按倍率缩放即可，不需要单独字段。
    sightRadius: base.sightRadius * tuning.senseScale,
    hearingRadius: base.hearingRadius * tuning.senseScale,
  });
  DIFFICULTY_CACHE.set(key, next);
  return next;
}

export function entityConfig(kind: EntityKind, lit: boolean, tuning?: EntityTuning): EntityConfig {
  const base = kind === 'hound' ? HOUND_ENTITY
    : kind === 'skinstealer' ? (lit ? SKINSTEALER_LIT : SKINSTEALER_DARK)
    : DEFAULT_ENTITY;
  if (!tuning) return base;
  return scaled(kind, lit, base, tuning);
}

export interface EntityState {
  readonly kind: EntityKind;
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
  /** 刷新后的短暂巡逻保护，不参与追逐与抓取。 */
  spawnProtection: number;
  searchTime?: number;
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

export function createEntity(grid: MazeGrid, at?: GridPoint, seed = 1, spawnProtection = 0, kind: EntityKind = 'wanderer'): EntityState {
  const fallback = isWalkable(grid, grid.spawn.x, grid.spawn.y) ? grid.spawn : { x: 1, y: 1 };
  const cell = at ?? fallback;
  const { x, z } = cellWorld(cell.x, cell.y);
  return {
    kind,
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
    spawnProtection: Math.max(0, spawnProtection),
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
    if (!isWalkable(grid, x0, y0)) return false;
    if (x0 === x1 && y0 === y1) return true;

    const e2 = err * 2;
    if (e2 > -dy && e2 < dx &&
        !isWalkable(grid, x0 + sx, y0) && !isWalkable(grid, x0, y0 + sy)) return false;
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
  const queue = [{ ...from, distance: 0 }];
  const visited = new Set([from.y * grid.w + from.x]);
  const choices: GridPoint[] = [];
  for (let i = 0; i < queue.length; i += 1) {
    const { x, y, distance } = queue[i]!;
    if (distance >= 3) choices.push({ x, y });
    if (distance >= 9) continue;
    for (const next of neighbors(grid, x, y)) {
      const key = next.y * grid.w + next.x;
      if (visited.has(key)) continue;
      visited.add(key);
      queue.push({ ...next, distance: distance + 1 });
    }
  }
  const pool = choices.length ? choices : queue.slice(1);
  return pool[Math.floor(random() * pool.length)] ?? null;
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

function worldLineClear(
  grid: MazeGrid, x: number, z: number, endX: number, endZ: number, margin = 0,
): boolean {
  if (!isWalkableSegment(grid, x, z, endX, endZ)) return false;
  return margin === 0 || (
    isWalkableSegment(grid, x + margin, z, endX + margin, endZ) &&
    isWalkableSegment(grid, x - margin, z, endX - margin, endZ) &&
    isWalkableSegment(grid, x, z + margin, endX, endZ + margin) &&
    isWalkableSegment(grid, x, z - margin, endX, endZ - margin)
  );
}

/** Move only along a clear walkable segment; never teleport through walls. */
export function repelAfterAttack(grid: MazeGrid, state: EntityState, player: { x: number; z: number }): void {
  const originX = state.x, originZ = state.z;
  const angle = Math.atan2(originZ - player.z, originX - player.x);
  let bestX = originX, bestZ = originZ;
  let bestDistance = Math.hypot(originX - player.x, originZ - player.z);
  for (let i = 0; i < 8; i++) {
    const direction = angle + i * Math.PI / 4;
    for (let meters = .25; meters <= 6; meters += .25) {
      const x = originX + Math.cos(direction) * meters;
      const z = originZ + Math.sin(direction) * meters;
      if (!worldLineClear(grid, originX, originZ, x, z, .29)) break;
      const distance = Math.hypot(x - player.x, z - player.z);
      if (distance > bestDistance) { bestDistance = distance; bestX = x; bestZ = z; }
    }
  }
  state.x = bestX; state.z = bestZ;
  state.grabbed = false; state.mode = 'investigate'; state.alert = 0; state.memory = 0;
  state.lastKnown = null; state.path = []; state.pathIndex = 0; state.repel = 0;
  // Prevent repeated contact on consecutive frames in a narrow dead end.
  state.spawnProtection = Math.max(state.spawnProtection, .5);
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

  if (!worldLineClear(grid, state.x, state.z, nx, nz, 0.32)) return false;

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
  concealed = false,
  hideExit?: { x: number; z: number },
  /** 玩家离地高度（上帝模式飞行）：非 0 时实体够不到，也听不清 */
  playerLift = 0,
  /** 玩家是否蹲着：蹲下压低身体，远处不容易被看见 */
  playerCrouching = false,
  holdHideSearch = false,
): StepInfo {
  // grabbed 是「这一帧抓到了」的单帧事件，不是持久状态。
  // 必须放在函数最开头复位：贴洞搜寻分支会提前 return，
  // 如果复位留在后面，那条路径会带着上一帧的 true 出去。
  state.grabbed = false;
  // 原来是纯 2D 距离：飞到 200 米正上方，水平距离≈0，照样被抓住。
  // 这里把高度差并进来。
  const lift = Number.isFinite(playerLift) ? Math.abs(playerLift) : 0;
  const distance = Math.hypot(player.x - state.x, player.z - state.z, lift);
  const selfCell = entityCell(state);

  if (concealed && hideExit && (state.mode === 'chase' || state.mode === 'search')) {
    const near = Math.hypot(state.x - hideExit.x, state.z - hideExit.z);
    if (!state.searchTime) { state.path = []; state.pathIndex = 0; state.repel = 0; }
    state.searchTime = (state.searchTime ?? 0) + dt;
    state.mode = 'search';
    // 玩家钻进洞口后，实体要在洞口附近搜寻满 10 秒才放弃（原来只有 4.5 秒，太快走开）
    if (holdHideSearch || state.searchTime < 10) {
      if (near > 1.25) {
        state.repel -= dt;
        if (state.repel <= 0) {
          state.repel = 0.6;
          state.path = findPath(grid, selfCell, { x: Math.floor(hideExit.x / CELL_SIZE_METERS), y: Math.floor(hideExit.z / CELL_SIZE_METERS) });
          state.pathIndex = 0;
        }
        followPath(state, config.patrolSpeed, dt);
      }
    } else {
      if (state.repel <= 0 || !state.path.length) {
        const known = pickPatrolTarget(grid, selfCell, lcg(++state.seed));
        state.path = known ? findPath(grid, selfCell, known) : [];
        state.pathIndex = 0;
        state.repel = 4;
      }
      state.repel -= dt;
      followPath(state, config.patrolSpeed, dt);
      if (near > 10) {
        state.mode = 'patrol';
        state.alert = state.memory = 0;
        state.lastKnown = null;
      }
    }
    return { mode: state.mode, distance, grabbed: false };
  }
  state.searchTime = 0;
  if (concealed && !hideExit && (state.mode === 'chase' || state.mode === 'search' || state.mode === 'grab' || state.memory > 0)) {
    state.mode = 'patrol'; state.memory = 0; state.alert = 0; state.lastKnown = null;
    state.path = []; state.pathIndex = 0; state.repel = 0;
  }
  // 朝向视锥：实体面朝的半平面（180°）内才算「看见」。
  // 之前只要在半径内、有视线就会追，等于背后长眼睛。
  const facingDot = Math.cos(state.yaw) * (player.x - state.x) + Math.sin(state.yaw) * (player.z - state.z);
  // 蹲下会把自己压进家具高度，远处不容易被注意到
  const crouchHide = playerCrouching && distance > 9;
  // 贴脸距离下朝向没有意义（点积在 0 附近），此时直接算看见
  const pointBlank = distance <= 2;
  const sees = lift < 2.5 && !concealed && !crouchHide && distance <= config.sightRadius &&
    (pointBlank || facingDot > 0) && worldLineClear(grid, state.x, state.z, player.x, player.z);
  const previousMode = state.mode;
  const spawnProtected = state.spawnProtection > 0;
  if (spawnProtected) state.spawnProtection = Math.max(0, state.spawnProtection - dt);

  // 听觉：脚步声 + 额外声源，都要经过墙体衰减
  let heardStrength = 0;
  let heardAt: { x: number; z: number } | null = null;
  const onFloor = (point: { x: number; z: number }): boolean =>
    isWalkable(grid, Math.floor(point.x / CELL_SIZE_METERS), Math.floor(point.z / CELL_SIZE_METERS));

  // 硬规则：玩家在跑步（响度接近 1）且距离 5 米以内 —— 必定被听见，
  // 不受墙体衰减影响。这是「跑动暴露位置」的核心反馈。
  if (!spawnProtected && !concealed && lift < 2.5 && playerLoudness >= 0.85 && distance <= 5) {
    heardStrength = 1;
    heardAt = { x: player.x, z: player.z };
  }

  if (!spawnProtected && !concealed && lift < 2.5 && playerLoudness > 0.01 && heardStrength === 0) {
    const result = hears(
      grid,
      { x: player.x, z: player.z, kind: 'step', intensity: playerLoudness },
      state.x,
      state.z,
      Math.round(dt * 1000),
    );
    if (result.strength > HEARING_THRESHOLD && result.distance <= config.hearingRadius) {
      heardStrength = result.strength;
      heardAt = onFloor(result.perceived) ? result.perceived : player;
    }
  }

  for (const sound of spawnProtected ? [] : extraSounds) {
    const result = hears(grid, sound, state.x, state.z, Math.round(dt * 1000) + 7);
    if (result.strength > heardStrength && result.distance <= config.hearingRadius) {
      heardStrength = result.strength;
      heardAt = onFloor(result.perceived) ? result.perceived : sound;
    }
  }

  const hearsSomething = heardAt !== null && heardStrength > HEARING_THRESHOLD;

  // ---- 感知与记忆 ----
  if (spawnProtected) {
    state.alert = 0;
    state.memory = 0;
    state.lastKnown = null;
  } else if (sees) {
    state.alert = Math.min(1, state.alert + dt * 3.2);
    state.lastKnown = { x: player.x, z: player.z };
    if (previousMode === 'chase' || state.alert >= config.chaseThreshold) state.memory = config.memoryTime;
  } else if (hearsSomething && heardAt) {
    // 声音只引来查看，不建立长期记忆；定位是模糊的
    state.alert = Math.min(1, Math.max(state.alert + dt * 1.6 * heardStrength, heardStrength > 0.23 ? config.investigateThreshold + 0.12 : 0));
    if (state.memory <= 0 && onFloor(heardAt)) state.lastKnown = heardAt;
  } else if (state.memory <= 0) {
    state.alert = Math.max(0, state.alert - dt * config.alertDecay);
  }

  if (state.memory > 0) state.memory = Math.max(0, state.memory - dt);

  // ---- 抓取判定 ----
  if (!spawnProtected && distance <= config.grabRadius && sees) {
    state.mode = 'grab';
    state.grabbed = true;
    return { mode: state.mode, distance, grabbed: true };
  }

  // ---- 状态机 ----
  if (spawnProtected) {
    state.mode = 'patrol';
  } else if (state.memory > 0 || (sees && state.alert >= config.chaseThreshold)) {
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
      state.path = [];
      state.pathIndex = 0;
      state.repel = 0;
      return { mode: state.mode, distance, grabbed: false };
    }
  }

  // ---- 路径规划 ----
  state.repel -= dt;
  const known = state.lastKnown;
  const last = state.path.at(-1);
  const targetChanged = known && (!last || last.x !== Math.floor(known.x / CELL_SIZE_METERS) ||
    last.y !== Math.floor(known.z / CELL_SIZE_METERS));
  const modeChanged = state.mode !== previousMode;
  const sameDestination = !!known && !!last && last.x === Math.floor(known.x / CELL_SIZE_METERS) &&
    last.y === Math.floor(known.z / CELL_SIZE_METERS);
  // A chase/investigate transition does not invalidate an already valid route to the same cell.
  const needPath = (modeChanged && (!known || !sameDestination)) || (state.repel <= 0 &&
    (state.path.length === 0 || (state.mode !== 'patrol' && targetChanged)));

  if (needPath) {
    state.repel = state.mode === 'patrol' ? 1.6 : config.repathInterval;
    let goal: GridPoint | null = null;
    if (state.mode === 'patrol') {
      state.seed = (Math.imul(state.seed, 1664525) + 1013904223) >>> 0;
      goal = pickPatrolTarget(grid, selfCell, lcg(state.seed));
    } else if (known) {
      goal = { x: Math.floor(known.x / CELL_SIZE_METERS), y: Math.floor(known.z / CELL_SIZE_METERS) };
    }
    state.path = goal ? findPath(grid, selfCell, goal) : [];
    const next = state.path[1];
    if (next) {
      const waypoint = cellWorld(next.x, next.y);
      state.pathIndex = worldLineClear(grid, state.x, state.z, waypoint.x, waypoint.z, 0.29) ? 1 : 0;
    } else {
      state.pathIndex = 0;
    }
  }

  followPath(state, speed, dt);

  return { mode: state.mode, distance, grabbed: false };
}
