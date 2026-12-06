import { createEntity, hasLineOfSight, type EntityState } from './entity';
import { reachableCells } from './level';
import { CELL_SIZE_METERS, type GridPoint, type MazeGrid } from './maze';

export const SPAWN_GRACE_SECONDS = 60;
export const SPAWN_RADIUS_METERS = 20;
const SPAWN_TOLERANCE_METERS = 2;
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

/** Prefer a reachable cell 18–22 m away, around a wall when possible. */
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
    if (meters < 15 || meters > 26) continue;
    if (previous && (distance(previous.spawnedAt, point) < RETRY_CLEARANCE_METERS ||
        distance(previous.caughtAt, point) < RETRY_CLEARANCE_METERS)) continue;
    const error = Math.abs(meters - SPAWN_RADIUS_METERS);
    if (error < nearest) nearest = error;
    candidates.push({ cell: { x, y }, error });
  }
  const ring = candidates.filter(({ error }) => error <= Math.max(SPAWN_TOLERANCE_METERS, nearest + 0.25));
  const sheltered = ring.filter(({ cell }) => !hasLineOfSight(grid, origin, cell));
  const pool = sheltered.length ? sheltered : ring;
  return pool[Math.floor(random() * pool.length)]?.cell;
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
      entity = createEntity(grid, cell, seed);
      spawnedAt = { x: entity.x, z: entity.z };
      return entity;
    },
    get spawn() { return spawnedAt; },
    get protectionLeft() { return Math.max(0, SPAWN_GRACE_SECONDS - elapsed); },
  };
}
