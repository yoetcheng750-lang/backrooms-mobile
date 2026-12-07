import { GAME_CONFIG } from '../config';
import { createEntity, hasLineOfSight, type EntityState, type EntityKind } from './entity';
import { reachableCells } from './level';
import { CELL_SIZE_METERS, type GridPoint, type MazeGrid } from './maze';

export const SPAWN_GRACE_SECONDS = GAME_CONFIG.encounter.graceSeconds;
export const SPAWN_RADIUS_METERS = GAME_CONFIG.encounter.spawnRadiusMeters;
const SPAWN_TOLERANCE_METERS = GAME_CONFIG.encounter.spawnToleranceMeters;
const RESPAWN_MAX_METERS = GAME_CONFIG.encounter.respawnMaxMeters;
const RETRY_CLEARANCE_METERS = GAME_CONFIG.encounter.retryClearanceMeters;

export interface WorldPosition {
  readonly x: number;
  readonly z: number;
}

export interface PreviousEncounter {
  readonly spawnedAt: WorldPosition;
  readonly caughtAt: WorldPosition;
}

function distance(a: WorldPosition, b: WorldPosition): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Prioritize a nearby, reachable spot with cover. Open rooms still admit a distant spawn. */
export function chooseEncounterStart(grid: MazeGrid, player: WorldPosition, previous?: PreviousEncounter,
  random: () => number = Math.random, yaw?: number, hideExit?: WorldPosition): GridPoint | undefined {
  const origin = { x: Math.floor(player.x / CELL_SIZE_METERS), y: Math.floor(player.z / CELL_SIZE_METERS) };
  const reachable = reachableCells(grid, origin.x, origin.y);
  const candidates: Array<{ cell: GridPoint; error: number; steps: number }> = [];
  let nearest = Infinity;
  for (const [key, steps] of reachable) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    const point = { x: (x + 0.5) * CELL_SIZE_METERS, z: (y + 0.5) * CELL_SIZE_METERS };
    const meters = distance(player, point);
    if (meters < (yaw === undefined ? GAME_CONFIG.encounter.minimumSpawnMeters : GAME_CONFIG.encounter.minimumSpawnWithFacingMeters) || meters > (yaw === undefined ? GAME_CONFIG.encounter.maximumSpawnWithoutFacingMeters : RESPAWN_MAX_METERS)) continue;
    if (hideExit && distance(hideExit, point) < GAME_CONFIG.encounter.hideExitClearanceMeters) continue;
    if (yaw !== undefined && (Math.cos(yaw) * (point.x - player.x) + Math.sin(yaw) * (point.z - player.z)) / meters > 0.68 &&
        hasLineOfSight(grid, origin, { x, y })) continue;
    if (previous && (distance(previous.spawnedAt, point) < RETRY_CLEARANCE_METERS ||
        distance(previous.caughtAt, point) < RETRY_CLEARANCE_METERS)) continue;
    const error = Math.abs(meters - SPAWN_RADIUS_METERS);
    if (error < nearest) nearest = error;
    candidates.push({ cell: { x, y }, error, steps });
  }
  const ring = candidates.filter(({ error }) => error <= Math.max(SPAWN_TOLERANCE_METERS, nearest + 0.25));
  const local = ring.filter(({ steps }) => steps <= 18);
  const eligible = local.length ? local : ring;
  const covered = eligible.filter(({ cell }) => !hasLineOfSight(grid, origin, cell));
  const pool = covered.length ? covered : eligible;
  return pool[Math.floor(random() * pool.length)]?.cell;
}

export function createEncounter(
  grid: MazeGrid,
  seed: number,
  previous?: PreviousEncounter,
  random = Math.random,
  kind: EntityKind = 'wanderer',
  /** 难度覆盖：未传则用 GAME_CONFIG 的默认值 */
  tuning?: { graceSeconds: number; spawnProtectionSeconds: number },
) {
  // `??` 挡不住 NaN：NaN 会让 elapsed < nextAttempt 恒为假，
  // 每次 advance 都跑一遍全图选点，手机上直接掉帧。
  const finite = (v: number | undefined, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  const grace = finite(tuning?.graceSeconds, SPAWN_GRACE_SECONDS);
  const protection = finite(tuning?.spawnProtectionSeconds, GAME_CONFIG.encounter.spawnProtectionSeconds);
  let elapsed = 0;
  let nextAttempt = grace;
  let entity: EntityState | undefined;
  let spawnedAt: WorldPosition | undefined;
  return {
    advance(seconds: number, player: WorldPosition, yaw?: number, hideExit?: WorldPosition, allowSpawn = true): EntityState | undefined {
      if (entity && (entity.mode === 'chase' || entity.mode === 'search' || entity.mode === 'grab' || distance(entity, player) <= 110)) return entity;
      if (entity) {
        entity = undefined;
        nextAttempt = elapsed + 2;
      }
      if (!allowSpawn) return undefined;
      elapsed += Math.max(0, seconds);
      if (elapsed < nextAttempt) return undefined;
      const cell = chooseEncounterStart(grid, player, previous, random, yaw, hideExit);
      if (!cell) {
        nextAttempt = elapsed + 1;
        return undefined;
      }
      entity = createEntity(grid, cell, seed, protection, kind);
      spawnedAt = { x: entity.x, z: entity.z };
      return entity;
    },
    get spawn() { return spawnedAt; },
    /** 距离实体首次刷新的秒数（未刷新前的倒计时） */
    get graceLeft() { return Math.max(0, grace - elapsed); },
    /** 当前实体的出生保护剩余；没有实体时为 0 */
    get protectionLeft() { return entity ? Math.max(0, entity.spawnProtection) : 0; },
  };
}
