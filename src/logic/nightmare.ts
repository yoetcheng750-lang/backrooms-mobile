import type { DifficultyId } from '../config';
import type { WorldPosition } from './encounter';
import { countWalls } from './hearing';
import { CELL_SIZE_METERS, isWalkable, type MazeGrid } from './maze';

const MIN_DISTANCE = 7;
const MAX_DISTANCE = 16;
const SEARCH_CELLS = Math.ceil(MAX_DISTANCE / CELL_SIZE_METERS);
const GAZE_COS = Math.cos(12 * Math.PI / 180);
const KILL_DISTANCE = 1.6;
export const NIGHTMARE_HEIGHT = 1.66;
export const NIGHTMARE_GAZE_SECONDS = 5;

interface NightmarePresence extends WorldPosition {
  gazeSeconds: number;
}

interface NightmareObserver extends WorldPosition {
  readonly yaw: number;
  readonly pitch: number;
  readonly eyeY: number;
}

/**
 * 梦魇（笑魇）的出现条件：
 *   简单档 —— 不出现
 *   中等 / 困难 —— Level 2 出现
 * 其它关卡一律不出现。
 */
export function nightmareEnabled(level: string, difficulty: DifficultyId): boolean {
  return level === 'level-2' && difficulty !== 'calm';
}

function facing(observer: NightmareObserver, point: WorldPosition): number {
  const dx = point.x - observer.x;
  const dz = point.z - observer.z;
  const dy = NIGHTMARE_HEIGHT - observer.eyeY;
  return ((Math.cos(observer.yaw) * dx + Math.sin(observer.yaw) * dz) * Math.cos(observer.pitch) +
    Math.sin(observer.pitch) * dy) / Math.max(0.01, Math.hypot(dx, dy, dz));
}

export function createNightmare(grid: MazeGrid, grace: number, high: boolean, random = Math.random) {
  let time = 0;
  let nextAttempt = grace + 16;
  let active: NightmarePresence | undefined;

  function clear(): void {
    active = undefined;
    nextAttempt = time + (high ? 62 : 90) + random() * 18;
  }

  return {
    advance(seconds: number, observer: NightmareObserver, canSpawn: boolean, canInteract: boolean,
      isLit: (point: WorldPosition) => boolean): { presence?: NightmarePresence; watching?: boolean; killed?: boolean } {
      time += seconds;
      if (active) {
        const meters = Math.hypot(active.x - observer.x, active.z - observer.z);
        if (meters > 27) {
          clear();
          return {};
        }
        const visible = canInteract && countWalls(grid, observer.x, observer.z, active.x, active.z) === 0;
        if (visible && meters <= KILL_DISTANCE) return { presence: active, killed: true };
        const watching = visible && facing(observer, active) >= GAZE_COS;
        active.gazeSeconds = watching ? active.gazeSeconds + seconds : 0;
        if (active.gazeSeconds + 1e-8 >= NIGHTMARE_GAZE_SECONDS) {
          clear();
          return {};
        }
        return { presence: active, watching };
      }
      if (!canSpawn || time < nextAttempt) return {};
      nextAttempt = time + 6 + random() * 4;
      const gx = Math.floor(observer.x / CELL_SIZE_METERS);
      const gz = Math.floor(observer.z / CELL_SIZE_METERS);
      const candidates: WorldPosition[] = [];
      for (let y = gz - SEARCH_CELLS; y <= gz + SEARCH_CELLS; y += 1) {
        for (let x = gx - SEARCH_CELLS; x <= gx + SEARCH_CELLS; x += 1) {
          if (!isWalkable(grid, x, y)) continue;
          const point = { x: (x + 0.5) * CELL_SIZE_METERS, z: (y + 0.5) * CELL_SIZE_METERS };
          const meters = Math.hypot(point.x - observer.x, point.z - observer.z);
          // 0.88 ≈ 正前方 28° 内，草丛外的位置全被判掉，实际很难刷出。放宽到 0.55 ≈ 57°。
          if (meters < MIN_DISTANCE || meters > MAX_DISTANCE || facing(observer, point) < 0.55) continue;
          if (countWalls(grid, observer.x, observer.z, point.x, point.z) || isLit(point)) continue;
          candidates.push(point);
        }
      }
      const point = candidates[Math.floor(random() * candidates.length)];
      if (point) active = { ...point, gazeSeconds: 0 };
      return { presence: active, watching: !!active && facing(observer, active) >= GAZE_COS };
    },
  };
}
