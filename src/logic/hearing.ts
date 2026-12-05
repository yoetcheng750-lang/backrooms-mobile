import { CELL_SIZE_METERS, isWalkable, type MazeGrid } from './maze';

/**
 * 听觉模型：声音经过墙体衰减后才被实体听见，且听到的位置有误差。
 *
 * 设计目标：
 * - 隔墙的声音会明显变弱（每穿一堵 ×0.55）
 * - 距离衰减（每 8 米强度减半）
 * - 不同声源有不同基础响度
 * - 听到的位置带误差，误差随穿墙数量增大
 */

export type SoundKind = 'step' | 'switch' | 'door' | 'impact' | 'voice';

/** 每种声源的基础响度（脚步声为 1.0 基准） */
export const SOUND_LOUDNESS: Record<SoundKind, number> = {
  step: 1,
  switch: 0.85,
  door: 1.25,
  impact: 1.7,
  voice: 1.4,
};

/** 每穿过一堵墙，强度乘以这个系数 */
const WALL_ATTENUATION = 0.55;
/** 每多少米强度减半 */
const HALF_DISTANCE = 8;
/** 听到声音的最低强度 */
export const HEARING_THRESHOLD = 0.06;

export interface SoundEvent {
  readonly x: number;
  readonly z: number;
  readonly kind: SoundKind;
  /** 0..1，声源本身的强度（跑动 1、走路 0.45、蹲行 0.12） */
  readonly intensity: number;
}

export interface HearingResult {
  /** 传到听者处的强度；低于阈值视为听不见 */
  readonly strength: number;
  /** 中间挡了几堵墙 */
  readonly walls: number;
  readonly distance: number;
  /** 听者以为的声源位置（带误差） */
  readonly perceived: { x: number; z: number };
}

/** 沿两点连线数穿过的墙格数量 */
export function countWalls(
  grid: MazeGrid,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): number {
  const distance = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.max(2, Math.ceil(distance / (CELL_SIZE_METERS * 0.4)));

  let walls = 0;
  let inWall = false;

  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    const cx = Math.floor(x / CELL_SIZE_METERS);
    const cy = Math.floor(z / CELL_SIZE_METERS);
    const blocked = !isWalkable(grid, cx, cy);

    // 只统计「从通路进入墙体」的次数，避免长墙被数成十几堵
    if (blocked && !inWall) walls += 1;
    inWall = blocked;
  }

  return walls;
}

/**
 * 计算一个声音传到听者处的强度与定位误差。
 * seed 用来保证同一帧的抖动稳定（默认用坐标哈希）。
 */
export function hears(
  grid: MazeGrid,
  sound: SoundEvent,
  listenerX: number,
  listenerZ: number,
  seed = 0,
): HearingResult {
  const distance = Math.hypot(sound.x - listenerX, sound.z - listenerZ);
  const walls = countWalls(grid, sound.x, sound.z, listenerX, listenerZ);

  const base = sound.intensity * (SOUND_LOUDNESS[sound.kind] ?? 1);
  const distanceFalloff = 1 / (1 + distance / HALF_DISTANCE);
  const strength = base * distanceFalloff * Math.pow(WALL_ATTENUATION, walls);

  // 误差：穿墙越多，定位越模糊（最多偏 3 米）
  const errorRadius = Math.min(3, walls * 0.7);
  let h = (seed + Math.round(sound.x * 13) * 7 + Math.round(sound.z * 17)) >>> 0;
  h = (h * 1664525 + 1013904223) >>> 0;
  const angle = (h % 628) / 100;
  h = (h * 1664525 + 1013904223) >>> 0;
  const radius = errorRadius * ((h % 1000) / 1000);

  return {
    strength,
    walls,
    distance,
    perceived: {
      x: sound.x + Math.cos(angle) * radius,
      z: sound.z + Math.sin(angle) * radius,
    },
  };
}

/** 玩家移动档位 → 脚步响度 */
export function stepIntensity(mode: 'idle' | 'walk' | 'jog' | 'run' | 'crouch'): number {
  switch (mode) {
    case 'run':
      return 1;
    case 'jog':
      return 0.62;
    case 'walk':
      return 0.42;
    case 'crouch':
      return 0.12;
    default:
      return 0;
  }
}
