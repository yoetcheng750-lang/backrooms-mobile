import { DIFFICULTIES, type DifficultyId } from '../config';
export function createDarkGate(seconds = 2) {
  let elapsed = 0;
  return { advance(dt: number, dark: boolean) {
    elapsed = dark ? Math.min(seconds, elapsed + (Number.isFinite(dt) ? Math.max(0,dt) : 0)) : 0;
    return elapsed + 1e-8 >= seconds;
  } };
}
export function chaseDrain(sanity: number, dt: number, difficulty: DifficultyId, chasing: boolean): number {
  return Math.max(0, sanity - (chasing ? Math.max(0,dt) * DIFFICULTIES[difficulty].chaseSanityDrainPerSecond : 0));
}
export function steamHealth(health: number, exposureSeconds: number, damagePerSecond: number): number {
  const next = health - Math.max(0, exposureSeconds) * Math.max(0, damagePerSecond);
  return next <= 1e-8 ? 0 : next;
}
export function escapeRemaining(remaining: number, dt: number): number { const next = remaining - Math.max(0,dt); return next <= 1e-8 ? 0 : next; }
export function tapeTime(seconds: number): string {
  const date = new Date(Date.UTC(1998,10,6,3,17,0) + Math.max(0,Math.floor(seconds))*1000);
  const two=(n:number)=>String(n).padStart(2,'0');
  return `${two(date.getUTCMonth()+1)}/${two(date.getUTCDate())}/${date.getUTCFullYear()}  ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
}
