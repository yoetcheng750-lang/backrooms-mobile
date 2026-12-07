import type { DifficultyId } from '../config';
/** Independent rescue cooldowns use real elapsed time, shared by all slots on this device. */
export const RESCUE_COOLDOWN_MS = 600_000;
export const LAST_STAND_SECONDS = 10;
export const WILL_HEART_RATE = 190;
export const WILL_STAMINA_FLOOR = .6;
export const RESCUE_STORE_KEY = 'backrooms.rescue.v1';
export type RescueKind = 'lastStand' | 'survivalWill';
export type RescueStorage = Pick<Storage, 'getItem' | 'setItem'>;
export function createRescueCooldowns(storage?: RescueStorage, clock: () => number = Date.now) {
  const deadlines: Record<RescueKind, number> = { lastStand: 0, survivalWill: 0 };
  try {
    const raw = JSON.parse(storage?.getItem(RESCUE_STORE_KEY) ?? '{}');
    for (const kind of ['lastStand', 'survivalWill'] as const) {
      const value = raw?.[kind];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) deadlines[kind] = Math.min(value, clock() + RESCUE_COOLDOWN_MS);
    }
  } catch { /* unavailable storage: preserve cooldown in memory */ }
  return {
    use(kind: RescueKind): boolean {
      const now = clock();
      if (now < deadlines[kind]) return false;
      deadlines[kind] = now + RESCUE_COOLDOWN_MS;
      try { storage?.setItem(RESCUE_STORE_KEY, JSON.stringify(deadlines)); } catch { /* memory fallback */ }
      return true;
    },
  };
}
export function createRescueSession(cooldowns: ReturnType<typeof createRescueCooldowns>, difficulty: DifficultyId = 'standard') {
  const enabled = difficulty !== 'nightmare';
  let protection = 0;
  let willArmed = true;
  return {
    get protection() { return protection; },
    advance(dt: number) { if (Number.isFinite(dt) && dt > 0) protection = Math.max(0, protection - dt); },
    onAttack(): 'activated' | 'protected' | 'unprotected' {
      if (difficulty !== 'calm') return 'unprotected';
      if (protection > 0) return 'protected';
      if (!cooldowns.use('lastStand')) return 'unprotected';
      protection = LAST_STAND_SECONDS;
      return 'activated';
    },
    onHeartRate(bpm: number, eligible: boolean): boolean {
      if (!enabled) return false;
      if (bpm <= 150) willArmed = true;
      if (!eligible || protection > 0 || !willArmed || !(bpm >= WILL_HEART_RATE)) return false;
      if (!cooldowns.use('survivalWill')) return false;
      willArmed = false;
      return true;
    },
  };
}
