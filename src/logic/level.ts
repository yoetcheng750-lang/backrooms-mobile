import { CELL_SIZE_METERS, isWalkable, type MazeGrid } from './maze';

/** 格子中心的世界坐标 */
function centerOf(x: number, y: number): { x: number; z: number } {
  return { x: (x + 0.5) * CELL_SIZE_METERS, z: (y + 0.5) * CELL_SIZE_METERS };
}
import type { ItemId } from './inventory';
import type { QuestDef } from './quest';
import { openLevels, questIdFor, type PlayableLevel } from './levels';
import { generateHideSpots, type HideSpot } from './hiding';

/**
 * 关卡定义：数据驱动。
 * Level 0 只是这份数据的一个实例，Level 1~5 复用同一套结构。
 */

export type PropKind = 'breaker' | 'mains' | 'exit' | 'locker' | 'archive';

export interface WallMount {
  readonly gx: number;
  readonly gy: number;
  /** Outward grid direction, from the reachable floor to the solid neighbor. */
  readonly dx: number;
  readonly dz: number;
}

const WALL_DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

export interface PropDef {
  readonly id: string;
  readonly kind: PropKind;
  /** 世界坐标（米） */
  readonly x: number;
  readonly z: number;
  /** 交互半径（米） */
  readonly radius: number;
  readonly wall?: WallMount;
  /** 储物柜/档案的内容；配电箱等为 undefined */
  readonly loot?: readonly { id: ItemId; count: number }[];
  /** 面板上显示的名字 */
  readonly name: string;
}

export interface LevelDef {
  readonly id: string;
  readonly name: string;
  readonly quests: readonly QuestDef[];
  readonly props: readonly PropDef[];
  /** 可蹲入的真实墙体凹室。 */
  readonly hideSpots: readonly HideSpot[];
  /** 出口所在位置（用于结算判定） */
  readonly exitId: string;
}

/** Level 0 的主线任务：数据，不是硬编码逻辑 */
export const LEVEL0_QUESTS: readonly QuestDef[] = [
  {
    id: 'level0-main',
    title: '任务目标',
    steps: [
      { id: 'breakers', text: '寻找并开启配电箱', need: 2 },
      { id: 'mains', text: '恢复区域供电', requires: ['breakers'] },
      { id: 'escape', text: '找到出口并离开', requires: ['mains'] },
    ],
  },
];

/** 广搜：从出生点能走到的所有格子 */
export function reachableCells(grid: MazeGrid, startX: number, startY: number): Map<string, number> {
  const key = (x: number, y: number): string => `${x},${y}`;
  const dist = new Map<string, number>();
  if (!isWalkable(grid, startX, startY)) return dist;

  dist.set(key(startX, startY), 0);
  const queue: Array<[number, number]> = [[startX, startY]];
  let head = 0;

  while (head < queue.length) {
    const [x, y] = queue[head]!;
    head += 1;
    const d = dist.get(key(x, y))!;

    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (!isWalkable(grid, nx, ny)) continue;
      if (dist.has(key(nx, ny))) continue;
      dist.set(key(nx, ny), d + 1);
      queue.push([nx, ny]);
    }
  }

  return dist;
}

interface Cell {
  x: number;
  y: number;
  wx: number;
  wz: number;
  wall?: WallMount;
  dist: number;
}

/** Mount points are inset so interaction and minimap lookups still address a floor cell. */
function wallPosition(cell: Cell, inset: number) {
  if (!cell.wall) throw new Error('缺少物件墙面锚点');
  const { dx, dz } = cell.wall;
  const offset = CELL_SIZE_METERS / 2 - inset;
  return { x: cell.wx + dx * offset, z: cell.wz + dz * offset, wall: cell.wall };
}

/**
 * 把物件摆到地图上。
 *
 * 约束：
 * - 必须在可达区域内（否则关卡不可能通关）
 * - 物件之间至少隔 minGap 格，避免全挤在一起
 * - 按距离分层：近的放柜子，远的放配电箱，最远的放出口
 */
/** 各类物件占地半径（米），用于间距与贴墙检查 */
const FOOTPRINT: Record<PropKind, number> = {
  breaker: 0.5, mains: 0.6, exit: 0.9, locker: 0.5, archive: 0.4,
};

export function placeLevel(
  grid: MazeGrid,
  spawnX: number,
  spawnY: number,
  seed = 1,
  lockerTarget = 8,
): { props: PropDef[]; exitId: string } {
  const reach = reachableCells(grid, spawnX, spawnY);

  const cells: Cell[] = [];
  for (const [key, dist] of reach) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    const { x: wx, z: wz } = centerOf(x, y);
    const sides = WALL_DIRECTIONS.filter(([dx, dz]) => !isWalkable(grid, x + dx, y + dz));
    const side = sides.length ? sides[((seed + x * 11 + y * 19) >>> 0) % sides.length] : undefined;
    cells.push({ x, y, wx, wz, dist, wall: side ? { gx: x, gy: y, dx: side[0], dz: side[1] } : undefined });
  }

  if (cells.length === 0) {
    return { props: [], exitId: '' };
  }

  // 按距离排序
  cells.sort((a, b) => a.dist - b.dist);

  const maxDist = cells[cells.length - 1]!.dist;
  const used: Array<{ cell: Cell; radius: number }> = [];
  /** 格子间隔 + 米制间距双重检查，避免大物件挤在一起 */
  const isFree = (c: Cell, gap: number, radius = 0.5): boolean =>
    used.every((u) => {
      const cells = Math.max(Math.abs(u.cell.x - c.x), Math.abs(u.cell.y - c.y));
      if (cells < gap) return false;
      const meters = Math.hypot(u.cell.wx - c.wx, u.cell.wz - c.wz);
      return meters >= u.radius + radius + 0.6;
    });

  const pick = (minRatio: number, maxRatio: number, gap: number, radius: number, mount = true): Cell | null => {
    const lo = Math.floor(maxDist * minRatio);
    const hi = Math.ceil(maxDist * maxRatio);
    const pool = cells.filter((c) => c.dist >= lo && c.dist <= hi && (!mount || c.wall) && isFree(c, gap, radius));
    if (pool.length === 0) return null;
    // 用 seed 做稳定的伪随机
    let h = seed >>> 0;
    for (const c of pool) h = (h * 1664525 + c.x * 31 + c.y * 17) >>> 0;
    const chosen = pool[h % pool.length]!;
    used.push({ cell: chosen, radius });
    return chosen;
  };

  function pickRequired(minRatio: number, maxRatio: number, gap: number, radius: number): Cell | null {
    const preferred = pick(minRatio, maxRatio, gap, radius);
    if (preferred) return preferred;
    // Small maps can exhaust the preferred distance bands. Reserve a fresh reachable cell.
    for (const fallbackGap of [4, 2, 1, 0]) {
      const fallback = pick(0, 1, fallbackGap, radius);
      if (fallback) return fallback;
    }
    return null;
  }

  const props: PropDef[] = [];

  const breakers: Cell[] = [];
  for (let i = 0; i < 2; i += 1) {
    const cell = pickRequired(0.35 + i * 0.2, 0.65 + i * 0.2, 12, FOOTPRINT.breaker);
    if (cell) breakers.push(cell);
  }

  const mains = pickRequired(0.7, 1, 12, FOOTPRINT.mains);
  const exit = pickRequired(0.8, 1, 10, FOOTPRINT.exit);

  breakers.forEach((cell, i) => {
    props.push({
      id: `breaker-${i + 1}`,
      kind: 'breaker',
      ...wallPosition(cell, 0.125),
      radius: 2.4,
      name: '配电箱',
    });
  });

  if (mains) props.push({
    id: 'mains',
    kind: 'mains',
    ...wallPosition(mains, 0.125),
    radius: 2.4,
    name: '总闸',
  });

  if (exit) props.push({
    id: 'exit',
    kind: 'exit',
    ...wallPosition(exit, 0.1),
    radius: 2.8,
    name: '出口门',
  });

  // 三个储物柜
  for (let i = 0; i < 3; i += 1) {
    const cell = pick(0.05, 0.5, 8, FOOTPRINT.locker);
    if (!cell) continue;
    props.push({
      id: `locker-${i + 1}`,
      kind: 'locker',
      ...wallPosition(cell, 0.26),
      radius: 2.2,
      name: '储物柜',
      loot: i === 0
        ? [{ id: 'battery', count: 1 }]
        : i === 1
          ? [{ id: 'almond_water', count: 1 }]
          : [{ id: 'battery', count: 2 }],
    });
  }

  // 两份档案
  for (let i = 0; i < 2; i += 1) {
    const cell = pick(0.15, 0.75, 8, FOOTPRINT.archive, false);
    if (!cell) continue;
    props.push({
      id: `archive-${i + 1}`,
      kind: 'archive',
      x: cell.wx,
      z: cell.wz,
      radius: 2.2,
      name: `调查档案 #${i + 1}`,
      loot: [{ id: 'archive', count: 1 }],
    });
  }

  // Add new lockers after legacy props so existing Level 0 IDs and positions stay stable.
  const originalLockers = props.filter((prop) => prop.kind === 'locker').length;
  const addCount = Math.max(0, lockerTarget - originalLockers);
  for (let i = 0; i < addCount; i += 1) {
    const position = i / Math.max(1, addCount - 1);
    const preferred = i === 0
      ? pick(2 / Math.max(1, maxDist), 9 / Math.max(1, maxDist), 1, FOOTPRINT.locker)
      : pick(Math.max(0.04, position - 0.15), Math.min(1, position + 0.08), 5, FOOTPRINT.locker);
    const cell = preferred ?? pickRequired(0.1, 0.95, 4, FOOTPRINT.locker);
    if (!cell) break;
    props.push({
      id: `locker-${i + 4}`,
      kind: 'locker',
      ...wallPosition(cell, 0.26),
      radius: 2.2,
      name: '储物柜',
      loot: [{ id: 'battery', count: i % 3 === 0 ? 2 : 1 }, { id: 'almond_water', count: 1 }],
    });
  }

  return { props, exitId: 'exit' };
}

export interface LevelValidation {
  ok: boolean;
  problems: string[];
}

/** 验证：所有关键物件都在可达区域内，且出口可达 */
export function validateLevel(
  grid: MazeGrid,
  spawnX: number,
  spawnY: number,
  level: Pick<LevelDef, 'props' | 'exitId'> & Partial<Pick<LevelDef, 'hideSpots'>>,
): LevelValidation {
  const reach = reachableCells(grid, spawnX, spawnY);
  const problems: string[] = [];

  const occupied = new Set<string>();
  for (const prop of level.props) {
    const cellX = Math.floor(prop.x / CELL_SIZE_METERS);
    const cellY = Math.floor(prop.z / CELL_SIZE_METERS);
    const cell = `${cellX},${cellY}`;
    if (prop.kind !== 'archive') {
      const wall = prop.wall;
      if (!wall || wall.gx !== cellX || wall.gy !== cellY || Math.abs(wall.dx) + Math.abs(wall.dz) !== 1 ||
          isWalkable(grid, wall.gx + wall.dx, wall.gy + wall.dz)) {
        problems.push(`${prop.name}（${prop.id}）缺少有效墙面锚点`);
      }
    }
    if (occupied.has(cell)) problems.push(`${prop.name}（${prop.id}）与其他物件重叠`);
    occupied.add(cell);
    if (!reach.has(cell)) {
      problems.push(`${prop.name}（${prop.id}）位于不可达区域`);
    }
  }

  const exit = level.props.find((p) => p.id === level.exitId && p.kind === 'exit');
  if (!exit) {
    problems.push('缺少有效出口物件');
  } else {
    const cellX = Math.floor(exit.x / CELL_SIZE_METERS);
    const cellY = Math.floor(exit.z / CELL_SIZE_METERS);
    if (!reach.has(`${cellX},${cellY}`)) problems.push('出口不可达');
  }

  for (const [index, spot] of (level.hideSpots ?? []).entries()) {
    const wall = spot.wall;
    if (level.props.some(({ wall: other }) => other?.gx === wall.gx && other.gy === wall.gy &&
        other.dx === wall.dx && other.dz === wall.dz)) problems.push(`躲藏点 ${spot.id} 占用了任务物件墙面`);
    if (!reach.has(`${wall.gx},${wall.gy}`)) problems.push(`躲藏点 ${spot.id} 不在可达区域`);
    if (isWalkable(grid, wall.gx + wall.dx, wall.gy + wall.dz)) problems.push(`躲藏点 ${spot.id} 面向通道而不是墙面`);
    if (Math.abs(wall.dx) + Math.abs(wall.dz) !== 1) problems.push(`躲藏点 ${spot.id} 的墙面方向无效`);
    if ((reach.get(`${wall.gx},${wall.gy}`) ?? Infinity) < 4) problems.push(`躲藏点 ${spot.id} 太靠近出生点`);
    if ((level.hideSpots ?? []).slice(0, index).some((other) => other.wall.gx === wall.gx && other.wall.gy === wall.gy && other.wall.dx === wall.dx && other.wall.dz === wall.dz)) {
      problems.push(`躲藏点 ${spot.id} 与另一个洞口重叠`);
    }
  }

  const requiredIds = ['breaker-1', 'breaker-2', 'mains', level.exitId];
  for (const id of requiredIds) {
    if (!level.props.some((prop) => prop.id === id)) problems.push(`缺少任务物件：${id}`);
  }
  const breakers = level.props.filter((p) => p.kind === 'breaker');
  if (breakers.length !== 2) problems.push(`配电箱数量异常（当前 ${breakers.length}，需要 2）`);
  if (level.props.filter((prop) => prop.kind === 'mains').length !== 1) problems.push('总闸数量异常');

  return { ok: problems.length === 0, problems };
}

export function createLevel(grid: MazeGrid, spawnX: number, spawnY: number, map: PlayableLevel, seed = 1): LevelDef {
  const { props, exitId } = placeLevel(grid, spawnX, spawnY, seed, map.supplies);
  const hideSpots = generateHideSpots(grid, spawnX, spawnY, seed, props.flatMap((prop) => prop.wall ? [prop.wall] : []));
  return {
    id: map.id,
    name: `${map.code} · ${map.name}`,
    quests: LEVEL0_QUESTS.map((quest) => ({ ...quest, id: questIdFor(map) })),
    props,
    hideSpots,
    exitId,
  };
}

export function createLevel0(grid: MazeGrid, spawnX: number, spawnY: number, seed = 1): LevelDef {
  return createLevel(grid, spawnX, spawnY, openLevels()[0]!, seed);
}
