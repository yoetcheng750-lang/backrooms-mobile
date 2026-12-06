import { createEntity, hasLineOfSight, type EntityState } from './entity';
import { reachableCells } from './level';
import { CELL_SIZE_METERS, type GridPoint, type MazeGrid } from './maze';

export const SPAWN_GRACE_SECONDS = 60;
export const SPAWN_RADIUS_METERS = 20;
const SPAWN_TOLERANCE_METERS = 3;
const RETRY_CLEARANCE_METERS = 8;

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

/** 只允许可达、视线外且直线与路径距离都足够远的刷新格。 */
export function chooseEncounterStart(grid: MazeGrid, player: WorldPosition, previous?: PreviousEncounter,
  random: () => number = Math.random): GridPoint | undefined {
  const origin = { x: Math.floor(player.x / CELL_SIZE_METERS), y: Math.floor(player.z / CELL_SIZE_METERS) };
  const reachable = reachableCells(grid, origin.x, origin.y);
  const candidates: Array<{ cell: GridPoint; error: number }> = [];
  let nearest = Infinity;
  for (const key of reachable.keys()) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    const point = { x: (x + 0.5) * CELL_SIZE_METERS, z: (y + 0.5) * CELL_SIZE_METERS };
    const meters = distance(player, point);
    const pathMeters = (reachable.get(key) ?? 0) * CELL_SIZE_METERS;
    if (meters < 22 || meters > 30 || pathMeters < 22) continue;
    if (hasLineOfSight(grid, origin, { x, y })) continue;
    if (previous && (distance(previous.spawnedAt, point) < RETRY_CLEARANCE_METERS ||
        distance(previous.caughtAt, point) < RETRY_CLEARANCE_METERS)) continue;
    const error = Math.abs(meters - SPAWN_RADIUS_METERS);
    if (error < nearest) nearest = error;
    candidates.push({ cell: { x, y }, error });
  }
  const ring = candidates.filter(({ error }) => error <= Math.max(SPAWN_TOLERANCE_METERS, nearest + 0.25));
  // 不再回退到可见候选：没有满足条件的位置就返回 undefined，由 encounter 延后重试。
  return ring[Math.floor(random() * ring.length)]?.cell;
}

export function createEncounter(grid: MazeGrid, seed: number, previous?: PreviousEncounter, random = Math.random) {
  let elapsed = 0;
  let nextAttempt = SPAWN_GRACE_SECONDS;
  let entity: EntityState | undefined;
  let spawnedAt: WorldPosition | undefined;
  return {
    advance(seconds: number, player: WorldPosition): EntityState | undefined {
      if (entity) return entity;
      elapsed += Math.max(0, seconds);
      if (elapsed < nextAttempt) return undefined;
      const cell = chooseEncounterStart(grid, player, previous, random);
      if (!cell) {
        nextAttempt = elapsed + 1;
        return undefined;
      }
      entity = createEntity(grid, cell, seed, 4);
      spawnedAt = { x: entity.x, z: entity.z };
      return entity;
    },
    get spawn() { return spawnedAt; },
    get protectionLeft() { return Math.max(0, SPAWN_GRACE_SECONDS - elapsed); },
  };
}
