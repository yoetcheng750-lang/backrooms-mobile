import { GAME_CONFIG } from '../config';
import type { WallMount } from './level';
import { CELL_SIZE_METERS } from './maze';
import { PLAYER_RADIUS } from './player';

export type Operation = 'car' | 'alarm-car' | 'crate' | 'light' | 'valve' | 'isolation' | 'pipe' | 'shutter' | 'rollup' | 'steam' | 'anomaly' | 'portal' | 'portal-red' | 'camp';
export type DeathCause = 'bacteria' | 'hound' | 'skinstealer' | 'wanderer' | 'sanity' | 'steam' | 'anomaly' | 'nightmare';
export const CAUSE_LABELS: Record<DeathCause, string> = {
  bacteria: 'Killed by Bacteria · 遭到细菌袭击',
  hound: 'Killed by a Hound · 遭到猎犬袭击',
  skinstealer: 'Killed by a Skin-Stealer · 遭到窃皮者袭击',
  wanderer: 'Killed by an entity · 遭到实体袭击',
  sanity: 'Sanity depleted · 理智消耗殆尽，你被黑暗吞噬了',
  steam: 'Steam exposure · 高压蒸汽致死',
  anomaly: 'Fatal anomaly · 越过了异常区域',
  nightmare: 'Killed by the Nightmare · 遭到梦魇袭击',
};

export const BATTERIES_REQUIRED = GAME_CONFIG.operations.batteriesRequired;
export const SHUTTER_SECONDS = GAME_CONFIG.operations.shutterSeconds;
export const ESCAPE_SECONDS = GAME_CONFIG.operations.escapeSeconds;
export const LIGHT_SECONDS = GAME_CONFIG.operations.lightSeconds;
export const LIGHT_RECHARGE = GAME_CONFIG.operations.lightRecharge;
export const VALVE_SECONDS = GAME_CONFIG.operations.valveSeconds;

export interface OperationSave {
  cells?: number;
  exitKey?: string;
  shutter?: number;
  escape?: number;
  health?: number;
  steamAge?: number;
  zeroElapsed?: number;
  chocolate?: number;
  stamina?: number;
  circuits?: Record<string, number>;
  valves?: Record<string, number>;
}

export function finiteRange(value: unknown, fallback: number, max: number, min = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(value, max)) : fallback;
}

export function steamPhase(time: number, index: number, emergency: boolean): 'pressure' | 'warning' | 'jet' | 'cooldown' {
  const cycle = steamCycle(index, emergency);
  const phase = (time + index * GAME_CONFIG.operations.steamPhaseOffset) % cycle;
  if (phase < cycle - GAME_CONFIG.operations.steamPressureTail) return 'pressure';
  if (phase < cycle - GAME_CONFIG.operations.steamWarningTail) return 'warning';
  if (phase < cycle - GAME_CONFIG.operations.steamJetTail) return 'jet';
  return 'cooldown';
}

function steamCycle(index: number, emergency: boolean): number {
  const tuning = GAME_CONFIG.operations;
  return (emergency ? tuning.steamEmergencyCycleSeconds : tuning.steamCycleSeconds) + index % 3 * tuning.steamCycleStep;
}

type Position = { readonly x: number; readonly z: number };

/** Clip the movement segment against the jet's wall-to-wall lane. */
export function steamExposure(source: Position & { wall: WallMount }, from: Position, to: Position): number {
  const { dx, dz } = source.wall;
  const fx = from.x - source.x;
  const fz = from.z - source.z;
  const vx = to.x - from.x;
  const vz = to.z - from.z;
  const inset = GAME_CONFIG.operations.steamWallInset;
  const width = GAME_CONFIG.operations.steamLaneHalfWidth + PLAYER_RADIUS;
  let enter = 0;
  let leave = 1;
  function clip(value: number, movement: number, min: number, max: number): boolean {
    if (Math.abs(movement) < 1e-8) return value >= min && value <= max;
    const first = (min - value) / movement;
    const last = (max - value) / movement;
    enter = Math.max(enter, Math.min(first, last));
    leave = Math.min(leave, Math.max(first, last));
    return leave > enter;
  }
  return clip(-dx * fx - dz * fz, -dx * vx - dz * vz, -inset, CELL_SIZE_METERS - inset) &&
    clip(dz * fx - dx * fz, dz * vx - dx * vz, -width, width) ? leave - enter : 0;
}

export const DEATH_ADVICE: Record<DeathCause, string> = {
  bacteria: '细菌循声和视线追踪；减少冲刺，利用转角或洞口脱离视线。',
  hound: '避免在猎犬附近制造响动，尽早寻找掩体。',
  skinstealer: '与可疑人影保持距离，利用地形逃离。',
  wanderer: '保持距离，减少噪声，观察实体移动方向。',
  sanity: '及时使用杏仁水，理智下降时避免长时间探索。',
  steam: '观察蒸汽预警，等冷却阶段再通过，或关闭截止阀。',
  anomaly: '不要跨越已知危险异常区域，寻找可通行路线。',
  nightmare: '仅中等及以上难度：远距离持续注视梦魇 5 秒，不要靠近。',
};

/** Exact overlap of the moving player with active jet intervals, including frame boundaries. */
export function steamExposureSeconds(
  source: Position & { wall: WallMount }, from: Position, to: Position,
  start: number, end: number, index: number, emergency: boolean,
  openFrom = start, openUntil = end,
): number {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  const activeFrom = Math.max(start, openFrom);
  const activeUntil = Math.min(end, openUntil);
  if (activeUntil <= activeFrom) return 0;
  const c = GAME_CONFIG.operations;
  const cycle = steamCycle(index, emergency);
  const offset = index * c.steamPhaseOffset;
  const duration = end - start;
  const at = (t: number) => ({x: from.x + (to.x-from.x)*(t-start)/duration, z: from.z + (to.z-from.z)*(t-start)/duration});
  let total = 0;
  for (let n = Math.floor((activeFrom + offset) / cycle); n <= Math.floor((activeUntil + offset) / cycle); n++) {
    const a = Math.max(activeFrom, (n + 1) * cycle - offset - c.steamWarningTail);
    const b = Math.min(activeUntil, (n + 1) * cycle - offset - c.steamJetTail);
    if (b > a) total += (b-a)*steamExposure(source, at(a), at(b));
  }
  return Math.min(duration,total);
}

/** The visual gate, map marker and actual interaction must agree even on old saves. */
export function canUseExit(levelId: string, powered: boolean, shutter: number, exitKey: string | undefined, targetId: string): boolean {
  return powered && exitKey === targetId && (levelId !== 'level-1' || shutter === 0);
}
