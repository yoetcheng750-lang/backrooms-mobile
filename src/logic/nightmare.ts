import type { DifficultyId } from '../config';
import type { WorldPosition } from './encounter';
import { CELL_SIZE_METERS, isWalkable, isWalkableSegment, type MazeGrid } from './maze';

/** 刷出后在玩家前方的距离范围 */
const MIN_DISTANCE = 2.2;
const MAX_DISTANCE = 15;
const SEARCH_CELLS = Math.ceil(MAX_DISTANCE / CELL_SIZE_METERS);
/** 注视判定的角度余量：约 ±12° */
const GAZE_COS = Math.cos(12 * Math.PI / 180);
/** 进入这个距离直接死亡 */
const KILL_DISTANCE = 1.6;
export const NIGHTMARE_HEIGHT = 1.66;
/** 盯住多久驱散 */
export const NIGHTMARE_GAZE_SECONDS = 5;
/** 灯变暗持续多久刷出 */
export const NIGHTMARE_DARK_SECONDS = 2;
/** 靠近到这个距离就停下注视，不会贴脸；玩家自己走过去才会触发死亡 */
const STOP_DISTANCE = 3.5;

interface NightmarePresence {
  x: number;
  z: number;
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

export interface NightmareStep {
  presence?: NightmarePresence;
  watching?: boolean;
  killed?: boolean;
  /** 这一帧刚刷出来 —— 用来触发追逐音效 */
  spawned?: boolean;
  /** 被盯着看够了，消失 */
  banished?: boolean;
}

/**
 * 梦魇遭遇。
 *
 * 规则（按设计文档）：
 *   1. 刷新条件：玩家所在的灯变暗约 2 秒 → 刷出
 *   2. 刷出后永久存在，不因为灯重新亮起而消失
 *   3. 它会持续朝玩家靠近并注视
 *   4. 盯住它 5 秒 → 自行消失
 *   5. 靠近到 1.6 米 → 死亡
 */
export function createNightmare(grid: MazeGrid, grace: number, high: boolean, random = Math.random) {
  let time = 0;
  /** 灯已经暗了多久（连续变暗才计数） */
  let darkSeconds = 0;
  let retry = 0;
  let active: NightmarePresence | undefined;
  /** 困难档靠得更快 */
  const approachSpeed = high ? 1.75 : 1.15;

  function clear(): void {
    active = undefined;
    darkSeconds = 0;
    retry = 0;
  }

  /** 在玩家前方找一个可站、无遮挡的格子 */
  function pickSpawn(observer: NightmareObserver): WorldPosition | undefined {
    const gx = Math.floor(observer.x / CELL_SIZE_METERS);
    const gz = Math.floor(observer.z / CELL_SIZE_METERS);
    const candidates: WorldPosition[] = [], side: WorldPosition[] = [];
    // Sample sub-cell positions, not only centers: tight corners/short halls must work too.
    for (let y = gz - SEARCH_CELLS; y <= gz + SEARCH_CELLS; y++) {
      for (let x = gx - SEARCH_CELLS; x <= gx + SEARCH_CELLS; x++) {
        if (!isWalkable(grid, x, y)) continue;
        for (const [ox, oz] of [[.5,.5],[.2,.5],[.8,.5],[.5,.2],[.5,.8]] as const) {
          const point = { x: (x + ox) * CELL_SIZE_METERS, z: (y + oz) * CELL_SIZE_METERS };
          const meters = Math.hypot(point.x - observer.x, point.z - observer.z);
          if (meters < MIN_DISTANCE || meters > MAX_DISTANCE) continue;
          if (!isWalkableSegment(grid, observer.x, observer.z, point.x, point.z)) continue;
          const dot = facing(observer, point);
          if (dot >= .72) candidates.push(point);
          else side.push(point);
        }
      }
    }
    const pool = candidates.length ? candidates : side;
    return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  }

  return {
    /** 当前是否已经刷出 */
    get active(): NightmarePresence | undefined { return active; },

    advance(
      seconds: number,
      observer: NightmareObserver,
      canSpawn: boolean,
      canInteract: boolean,
      isLit: (point: WorldPosition) => boolean,
    ): NightmareStep {
      if (!Number.isFinite(seconds) || seconds <= 0) return { presence: active };
      time += seconds;

      if (active) {
        // ---- 已刷出：永远不因为光照消失 ----
        const dx = observer.x - active.x;
        const dz = observer.z - active.z;
        const meters = Math.hypot(dx, dz);
        const visible = canInteract && isWalkableSegment(grid, observer.x, observer.z, active.x, active.z);

        // 主动靠近到注视距离就停住
        if (visible && meters > STOP_DISTANCE) {
          const step = Math.min(approachSpeed * seconds, meters - STOP_DISTANCE);
          if (step > 0) {
            const x = active.x + (dx / meters) * step;
            const z = active.z + (dz / meters) * step;
            if (isWalkable(grid, Math.floor(x / CELL_SIZE_METERS), Math.floor(z / CELL_SIZE_METERS))) {
              active.x = x;
              active.z = z;
            }
          }
        }

        if (visible && meters <= KILL_DISTANCE) return { presence: active, killed: true };

        const watching = visible && facing(observer, active) >= GAZE_COS;
        active.gazeSeconds = watching ? active.gazeSeconds + seconds : 0;
        if (active.gazeSeconds + 1e-8 >= NIGHTMARE_GAZE_SECONDS) {
          clear();
          return { banished: true };
        }
        return { presence: active, watching };
      }

      // ---- 未刷出：等灯变暗 ----
      if (!canSpawn || time < grace) {
        darkSeconds = 0;
        return {};
      }

      const darkNow = !isLit({ x: observer.x, z: observer.z });
      darkSeconds = darkNow ? Math.min(NIGHTMARE_DARK_SECONDS, darkSeconds + seconds) : 0;
      retry = Math.max(0, retry - seconds);
      if (darkSeconds + 1e-8 < NIGHTMARE_DARK_SECONDS || retry > 1e-8) return {};
      const point = pickSpawn(observer);
      if (!point) { retry = .25; return {}; }
      darkSeconds = 0;
      active = { ...point, gazeSeconds: 0 };
      return { presence: active, watching: facing(observer, active) >= GAZE_COS, spawned: true };
    },
  };
}
