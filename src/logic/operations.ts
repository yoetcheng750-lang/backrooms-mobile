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

export const BATTERIES_REQUIRED = 3;
export const SHUTTER_SECONDS = 15;
export const ESCAPE_SECONDS = 45;
export const LIGHT_SECONDS = 42;
export const LIGHT_RECHARGE = 25;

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
  const cycle = (emergency ? 6.7 : 10) + index % 3 * 0.8;
  const phase = (time + index * 1.81) % cycle;
  if (phase < cycle - 5) return 'pressure';
  if (phase < cycle - 3.6) return 'warning';
  if (phase < cycle - 1.6) return 'jet';
  return 'cooldown';
}
