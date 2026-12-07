import { CELL_SIZE_METERS, isWalkable, type MazeGrid } from './maze';
import { reachableCells, type LevelDef, type PropDef } from './level';

export type Surface = 'carpet' | 'concrete' | 'metal' | 'water';
export type Scare = 'shadow' | 'footsteps' | 'blackout' | 'radio' | 'shift';
export type Position = { x: number; z: number };
export const RADIO_INTERVAL_SECONDS = 300;
/** Simulation seconds, not loading or paused wall-clock time. Hold a due signal until safe. */
export function createRadioClock(saved?: number) {
  let remaining = typeof saved === 'number' && Number.isFinite(saved)
    ? Math.max(0, Math.min(RADIO_INTERVAL_SECONDS, saved)) : RADIO_INTERVAL_SECONDS;
  return {
    get remaining() { return remaining; },
    advance(dt: number, eligible: boolean): boolean {
      if (!Number.isFinite(dt) || dt <= 0) return false;
      remaining = Math.max(0, remaining - dt);
      if (remaining > 0 || !eligible) return false;
      remaining = RADIO_INTERVAL_SECONDS;
      return true;
    },
  };
}
/** One pending doorway animation per session; paused frames never advance it. */
export function createPortalTransit(duration = 0.35) {
  let pending: { remaining: number; finish: () => void } | undefined;
  return {
    get active() { return pending !== undefined; },
    start(finish: () => void): boolean {
      if (pending) return false;
      pending = { remaining: duration, finish };
      return true;
    },
    advance(dt: number): void {
      if (!pending || !Number.isFinite(dt) || dt <= 0) return;
      pending.remaining -= dt;
      if (pending.remaining > 1e-9) return;
      const finish = pending.finish;
      pending = undefined;
      finish();
    },
    cancel(): void { pending = undefined; },
  };
}
export const RADIO_MESSAGES = [
  'M.E.G.：保持冷静。不要跟随来源不明的脚步声。',
  '幸存者：我留下了一些补给，找找没有编号的门。',
  '未知频率：……回来。这里很安全。',
  'M.E.G.：警告，部分信号可能不是人类发出的。',
  '幸存者：地图有时会失真，记住附近的实体地标。',
] as const;
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
export function parseSeed(value: string): number | undefined {
  if (!/^\d{1,10}$/.test(value.trim())) return undefined;
  const seed = Number(value);
  return Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff ? seed : undefined;
}
export function randomSeed(): number { return Math.floor(Math.random() * 4294967296); }
const center = (x: number, y: number): Position => ({ x: (x + .5) * CELL_SIZE_METERS, z: (y + .5) * CELL_SIZE_METERS });
export interface Pocket { id: 'shelter' | 'sublevel'; entry: Position; inside: Position; exit: Position; minY: number; maxY: number; safe: boolean }
export function addExploration(grid: MazeGrid, level: LevelDef, seed: number): { grid: MazeGrid; level: LevelDef; pockets: Pocket[] } {
  const random = seededRandom(seed ^ 0x3f1b87);
  const mainWalkable = grid.warehouseExit ? { ...grid, cells: grid.cells.slice() } : grid;
  if (grid.warehouseExit) { const gate = grid.warehouseExit.gate; mainWalkable.cells[gate.y * grid.w + gate.x] = 0; }
  const candidates = [...reachableCells(mainWalkable, grid.spawn.x, grid.spawn.y)].filter(([key, d]) => {
    if (d < 7) return false;
    const [x, y] = key.split(',').map(Number) as [number, number];
    const p = center(x, y);
    return level.props.every(prop => Math.hypot(prop.x - p.x, prop.z - p.z) > 3.5) &&
      level.hideSpots.every(spot => Math.hypot(spot.entryX - p.x, spot.entryZ - p.z) > 2.5);
  });
  const props: PropDef[] = [...level.props];
  const pockets: Pocket[] = [];
  if (candidates.length < 2) return { grid, level, pockets };
  const h = grid.h + 20;
  const cells = new Uint8Array(grid.w * h); cells.set(grid.cells);
  for (const [index, id] of (['shelter', 'sublevel'] as const).entries()) {
    const separated = candidates.filter(([key]) => {
      const [x, y] = key.split(',').map(Number) as [number, number];
      const p = center(x, y);
      return pockets.every(other => Math.hypot(p.x - other.entry.x, p.z - other.entry.z) >= 9);
    });
    const pool = separated.length ? separated : candidates;
    const choice = pool[Math.floor(random() * pool.length)]!;
    candidates.splice(candidates.indexOf(choice), 1);
    const [x, y] = choice[0].split(',').map(Number) as [number, number];
    const entry = center(x, y);
    // Each pocket has a solid outer border and a separate portal; original rows are unchanged.
    const minY = grid.h + 3 + index * 9; const maxY = minY + 5;
    for (let gy = minY; gy <= maxY; gy++) for (let gx = 3; gx <= 9; gx++) {
      if (id === 'sublevel' && gx === 6 && gy !== minY + 1 && gy !== maxY - 1) continue;
      cells[gy * grid.w + gx] = 1;
    }
    const inside = center(4, minY + 1); const exit = center(3, minY + 1);
    const safe = id === 'shelter' && random() > .22;
    pockets.push({ id, entry, inside, exit, minY, maxY, safe });
    const portal = (suffix: string, p: Position, name: string): PropDef => ({ id: `explore-${id}-${suffix}`, kind: 'locker', feature: id === 'sublevel' ? 'portal-red' : 'portal', dynamic: true, ...p, radius: 2.4, name });
    props.push(portal('entry', entry, id === 'shelter' ? '无编号的安全屋门' : '异常红门'), portal('exit', exit, '返回原层级'));
    props.push({ id: `explore-${id}-cache`, kind: 'locker', feature: 'crate', ...center(8, maxY - 1), radius: 2.3, name: '幸存者遗留补给', loot: [{ id: 'almond_water', count: 1 }, { id: 'battery', count: 2 }, { id: 'chocolate', count: 1 }] });
    props.push({ id: `explore-${id}-note`, kind: 'archive', ...center(8, minY + 1), radius: 2.2, name: id === 'shelter' ? '营地记录' : '异常子层级观察记录', loot: [{ id: 'archive', count: 1 }] });
    if (id === 'shelter') props.push({ id: 'explore-shelter-rest', kind: 'locker', feature: 'camp', ...center(5, maxY - 1), radius: 2.3, name: '休息区' });
  }
  return { grid: { ...grid, h, cells }, level: { ...level, props }, pockets };
}
export function pocketAt(pockets: readonly Pocket[], position: Position): Pocket | undefined {
  const gy = Math.floor(position.z / CELL_SIZE_METERS), gx = Math.floor(position.x / CELL_SIZE_METERS);
  return pockets.find(p => gy >= p.minY && gy <= p.maxY && gx >= 3 && gx <= 9);
}
export function surfaceAt(style: string, x: number, z: number): Surface {
  if (style === 'lobby') return 'carpet';
  const cell = Math.abs(Math.floor(x / CELL_SIZE_METERS) * 31 + Math.floor(z / CELL_SIZE_METERS) * 17) % 11;
  return style === 'warehouse' ? (cell === 0 ? 'water' : 'concrete') : cell < 2 ? 'water' : cell < 7 ? 'metal' : 'concrete';
}
/** Move only through a locally connected, unoccupied floor; never rewrite objective geometry. */
export function anomalyDestination(grid: MazeGrid, position: Position, props: readonly PropDef[], random: () => number): Position | undefined {
  const sx = Math.floor(position.x / CELL_SIZE_METERS), sy = Math.floor(position.z / CELL_SIZE_METERS);
  const queue = [{ x: sx, y: sy, d: 0 }]; const seen = new Set([`${sx},${sy}`]); const choices: Position[] = [];
  for (let i = 0; i < queue.length; i++) {
    const { x, y, d } = queue[i]!;
    if (d >= 2 && props.every(p => Math.hypot(p.x - center(x, y).x, p.z - center(x, y).z) > 4)) choices.push(center(x, y));
    if (d === 3) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy, key = `${nx},${ny}`;
      if (!seen.has(key) && isWalkable(grid, nx, ny)) { seen.add(key); queue.push({ x: nx, y: ny, d: d + 1 }); }
    }
  }
  return choices[Math.floor(random() * choices.length)];
}
export function createScareClock(random: () => number) {
  let remaining = 30 + random() * 25;
  return { advance(dt: number, eligible: boolean): Scare | undefined {
    if (!eligible || !Number.isFinite(dt) || dt <= 0) return;
    remaining -= dt; if (remaining > 0) return;
    remaining = 35 + random() * 45;
    const events: Scare[] = ['shadow', 'footsteps', 'blackout', 'radio', 'shift'];
    return events[Math.floor(random() * events.length)];
  } };
}
export function createResolutionController() {
  let scale = 1, slow = 0, fast = 0;
  return { sample(fps: number, target: number, seconds: number, enabled: boolean): number {
    if (!enabled) { scale = 1; slow = fast = 0; return scale; }
    if (!Number.isFinite(fps) || !Number.isFinite(seconds) || seconds <= 0 || seconds > 2) { slow = fast = 0; return scale; }
    const goal = Math.min(60, Math.max(30, target));
    slow = fps < goal * .83 ? slow + seconds : 0;
    fast = fps >= goal * .96 ? fast + seconds : 0;
    if (slow >= 3) { scale = Math.max(.6, Math.round((scale - .1) * 10) / 10); slow = fast = 0; }
    if (fast >= 12) { scale = Math.min(1, Math.round((scale + .1) * 10) / 10); slow = fast = 0; }
    return scale;
  } };
}
export class BehaviourLog {
  private entries: string[] = [];
  private modes = new Map<string, string>();
  observe(key: string, mode: string, time: number, distance: number): void {
    if (this.modes.get(key) === mode) return;
    this.modes.set(key, mode); this.entries.push(`${time.toFixed(1)}s ${key} → ${mode} (${distance.toFixed(1)}m)`);
    if (this.entries.length > 60) this.entries.shift();
  }
  text(): string { return this.entries.join('\n') || '暂无实体状态变化'; }
}
