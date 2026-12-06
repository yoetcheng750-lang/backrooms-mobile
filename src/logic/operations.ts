import { GAME_CONFIG } from '../config';

export type Operation = 'car' | 'alarm-car' | 'crate' | 'light' | 'valve' | 'isolation' | 'pipe' | 'shutter' | 'rollup' | 'steam' | 'anomaly';
export type DeathCause = 'bacteria' | 'hound' | 'skinstealer' | 'wanderer' | 'sanity' | 'steam' | 'anomaly';
export const CAUSE_LABELS: Record<DeathCause, string> = {
  bacteria: 'Killed by Bacteria · 遭到细菌袭击',
  hound: 'Killed by a Hound · 遭到猎犬袭击',
  skinstealer: 'Killed by a Skin-Stealer · 遭到窃皮者袭击',
  wanderer: 'Killed by an entity · 遭到实体袭击',
  sanity: 'Sanity depleted · 理智消耗殆尽，你被黑暗吞噬了',
  steam: 'Steam exposure · 高压蒸汽致死',
  anomaly: 'Fatal anomaly · 越过了异常区域',
};

export const BATTERIES_REQUIRED = GAME_CONFIG.operations.batteriesRequired;
export const SHUTTER_SECONDS = GAME_CONFIG.operations.shutterSeconds;
export const ESCAPE_SECONDS = GAME_CONFIG.operations.escapeSeconds;
export const LIGHT_SECONDS = GAME_CONFIG.operations.lightSeconds;
export const LIGHT_RECHARGE = GAME_CONFIG.operations.lightRecharge;

export interface OperationSave {
  cells?: number;
  exitKey?: string;
  shutter?: number;
  escape?: number;
  health?: number;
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
  const cycle = (emergency ? GAME_CONFIG.operations.steamEmergencyCycleSeconds : GAME_CONFIG.operations.steamCycleSeconds) + index % 3 * GAME_CONFIG.operations.steamCycleStep;
  const phase = (time + index * GAME_CONFIG.operations.steamPhaseOffset) % cycle;
  if (phase < cycle - GAME_CONFIG.operations.steamPressureTail) return 'pressure';
  if (phase < cycle - GAME_CONFIG.operations.steamWarningTail) return 'warning';
  if (phase < cycle - GAME_CONFIG.operations.steamJetTail) return 'jet';
  return 'cooldown';
}
