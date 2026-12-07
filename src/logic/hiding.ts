import { CELL_SIZE_METERS, isWalkable, type GridPoint, type MazeGrid } from './maze';

export interface HideWall {
  readonly gx: number;
  readonly gy: number;
  readonly dx: number;
  readonly dz: number;
}

export interface HideSpot {
  readonly id: string;
  readonly wall: HideWall;
  /** 玩家应停在墙前的可行走位置。 */
  readonly entryX: number;
  readonly entryZ: number;
  /** 墙体凹室内部的位置，位于不可行走墙格中。 */
  readonly insideX: number;
  readonly insideZ: number;
  /** 面向破洞的朝向。 */
  readonly yaw: number;
}

export const NICHE_WIDTH = 0.82;
export const NICHE_HEIGHT = 0.84;
export const NICHE_DEPTH = 1.25;
export const NICHE_EYE_HEIGHT = 0.65;

const DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const SPAWN_CLEARANCE_CELLS = 4;
const SPOT_SEPARATION_CELLS = 3;

function distancesFrom(grid: MazeGrid, startX: number, startY: number): Map<string, number> {
  const result = new Map<string, number>();
  if (!isWalkable(grid, startX, startY)) return result;
  const queue: GridPoint[] = [{ x: startX, y: startY }];
  result.set(`${startX},${startY}`, 0);
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    const distance = result.get(`${current.x},${current.y}`)!;
    for (const [dx, dz] of DIRECTIONS) {
      const x = current.x + dx;
      const y = current.y + dz;
      const key = `${x},${y}`;
      if (!isWalkable(grid, x, y) || result.has(key)) continue;
      result.set(key, distance + 1);
      queue.push({ x, y });
    }
  }
  return result;
}

function hash(seed: number, x: number, y: number, direction: number): number {
  let value = (seed >>> 0) ^ Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b);
  value ^= Math.imul(direction + 1, 0xc2b2ae35);
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  return value >>> 0;
}

/**
 * 在出生点可达区域的墙面上生成真实凹室锚点。
 * 数量约为每 27 个可走格一个；使用 seed 保证同一地图可重复生成。
 */
export function generateHideSpots(
  grid: MazeGrid,
  spawnX: number,
  spawnY: number,
  seed = 1,
  blockedWalls: readonly HideWall[] = [],
  denseCorridors = false,
): HideSpot[] {
  const distances = distancesFrom(grid, spawnX, spawnY);
  if (!distances.size) return [];
  const blocked = new Set(blockedWalls.map((wall) => `${wall.gx},${wall.gy},${wall.dx},${wall.dz}`));
  const candidates: Array<{ gx: number; gy: number; dx: number; dz: number; distance: number; score: number }> = [];

  for (const [key] of distances) {
    const [gx, gy] = key.split(',').map(Number) as [number, number];
    const distance = distances.get(key)!;
    if (distance < SPAWN_CLEARANCE_CELLS) continue;
    for (const [index, [dx, dz]] of DIRECTIONS.entries()) {
      if (isWalkable(grid, gx + dx, gy + dz)) continue;
      if (blocked.has(`${gx},${gy},${dx},${dz}`)) continue;
      if (denseCorridors && !(!isWalkable(grid, gx - dx, gy - dz) &&
        isWalkable(grid, gx + dz, gy - dx) && isWalkable(grid, gx - dz, gy + dx))) continue;
      candidates.push({ gx, gy, dx, dz, distance, score: hash(seed, gx, gy, index) });
    }
  }

  candidates.sort((a, b) => a.score - b.score || a.gy - b.gy || a.gx - b.gx);
  const target = Math.max(1, Math.floor(distances.size / (denseCorridors ? 10 : 27)));
  const selected: typeof candidates = [];
  const fits = (candidate: typeof candidates[number]) => !selected.some(other =>
    (denseCorridors && Math.abs(other.distance - candidate.distance) < 4) ||
    Math.max(Math.abs(other.gx - candidate.gx), Math.abs(other.gy - candidate.gy)) < SPOT_SEPARATION_CELLS);

  const endpoint = denseCorridors ? grid.exits[0] : undefined;
  if (endpoint) {
    const toEnd = distancesFrom(grid, endpoint.x, endpoint.y);
    const routeLength = toEnd.get(`${spawnX},${spawnY}`) ?? 0;
    const corridor = candidates.filter(({ gx, gy, distance }) =>
      distance + (toEnd.get(`${gx},${gy}`) ?? Infinity) === routeLength);
    // Give each main corridor interval a hiding place before filling the side passages.
    for (let step = 7; step < routeLength && selected.length < target; step += 8) {
      let best: typeof corridor[number] | undefined;
      let offset = 4;
      for (const candidate of corridor) {
        const deviation = Math.abs(candidate.distance - step);
        if (deviation >= offset || !fits(candidate)) continue;
        offset = deviation;
        best = candidate;
      }
      if (best) selected.push(best);
    }
  }

  for (const candidate of candidates) {
    if (selected.length >= target) break;
    if (fits(candidate)) selected.push(candidate);
  }

  return selected.map(({ gx, gy, dx, dz }, index) => {
    const cx = (gx + 0.5) * CELL_SIZE_METERS;
    const cz = (gy + 0.5) * CELL_SIZE_METERS;
    const wallX = cx + dx * CELL_SIZE_METERS / 2;
    const wallZ = cz + dz * CELL_SIZE_METERS / 2;
    return {
      id: `hide-${index + 1}`,
      wall: { gx, gy, dx, dz },
      entryX: cx + dx * 0.88,
      entryZ: cz + dz * 0.88,
      insideX: wallX + dx * 0.82,
      insideZ: wallZ + dz * 0.82,
      yaw: Math.atan2(dz, dx),
    };
  });
}

/** 靠近洞口并面向洞口才允许进入。角度容差约 55°。 */
export function canEnterHideSpot(
  player: { x: number; z: number },
  yaw: number,
  spot: HideSpot,
  maxDistance = 1.3,
): boolean {
  const distance = Math.hypot(spot.entryX - player.x, spot.entryZ - player.z);
  if (distance > maxDistance) return false;
  const facing = Math.atan2(spot.wall.dz, spot.wall.dx);
  const difference = Math.atan2(Math.sin(facing - yaw), Math.cos(facing - yaw));
  return Math.abs(difference) <= (55 * Math.PI) / 180;
}

/** 躲藏时视线必须朝向洞口，而不是朝向凹室背板。 */
export function hideViewYaw(spot: HideSpot): number {
  const yaw = spot.yaw + Math.PI;
  return Math.atan2(Math.sin(yaw), Math.cos(yaw));
}

function smooth(progress: number): number {
  const t = Math.max(0, Math.min(1, progress));
  return t * t * (3 - 2 * t);
}

/** Align and crouch in the corridor before crossing the lintel. */
export function hideTransitionPose(
  spot: HideSpot, progress: number, entering: boolean, from: { x: number; z: number },
) {
  if (!entering) {
    return { ...interpolateHidePosition(spot, Math.min(1, progress / 0.72), false),
      blend: 1 - smooth((progress - 0.72) / 0.28) };
  }
  if (progress >= 0.4) return { ...interpolateHidePosition(spot, (progress - 0.4) / 0.6, true), blend: 1 };
  const align = smooth(progress / 0.4);
  return { x: from.x + (spot.entryX - from.x) * align, z: from.z + (spot.entryZ - from.z) * align, blend: align };
}

/** 以平滑曲线推进进洞/出洞动画；progress 为 0..1。 */
export function interpolateHidePosition(spot: HideSpot, progress: number, entering: boolean): { x: number; z: number } {
  const eased = smooth(progress);
  const from = entering ? { x: spot.entryX, z: spot.entryZ } : { x: spot.insideX, z: spot.insideZ };
  const to = entering ? { x: spot.insideX, z: spot.insideZ } : { x: spot.entryX, z: spot.entryZ };
  return { x: from.x + (to.x - from.x) * eased, z: from.z + (to.z - from.z) * eased };
}

/** Only pursuers present at entry are eligible for the ten-second escape. */
export function createHideEscape<T>() {
  let targets: T[] = [], elapsed = 0;
  return {
    begin(pursuers: readonly T[]) { targets=[...pursuers]; elapsed=0; },
    get active() { return targets.length>0; },
    has(target: T) { return targets.includes(target); },
    advance(dt: number, hidden: boolean): T[] {
      if(!hidden || !targets.length || !Number.isFinite(dt) || dt<=0) return [];
      elapsed+=dt;
      if(elapsed+1e-8<10) return [];
      const result=targets; targets=[]; return result;
    },
    clear() { targets=[]; elapsed=0; },
  };
}
