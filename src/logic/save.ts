import { getLevel } from './levels';
import { ITEMS, SLOT_COUNT } from './inventory';
import type { OperationSave } from './operations';
import type { InventoryState, ItemStack, TorchState } from './inventory';

/**
 * 存档系统：localStorage 持久化。
 *
 * 数据量很小（每个存档 1~3 KB），用同步 API 最简单也最可靠；
 * WebView 的 localStorage 在应用重启后依然存在。
 */

const STORE_KEY = 'backrooms.saves.v1';
const ACTIVE_KEY = 'backrooms.lastSave.v1';

export interface SaveSnapshot {
  /** 地图种子 */
  seed: number;
  /** 关卡 id（level-0 等） */
  levelId: string;
  /** Level 0 supports a size override. Store the generation size with its coordinates. */
  mapSize?: { w: number; h: number };
  sanity?: number;
  operation?: OperationSave;
  /** 玩家位置与朝向 */
  player: { x: number; z: number; yaw: number; pitch: number };
  /** 背包 */
  inventory: InventoryState;
  /** 手电 */
  torch: TorchState;
  /** 任务进度：stepId → progress */
  quest: { id: string; steps: Array<{ id: string; progress: number; done: boolean }> };
  /** 已解锁的档案条目 */
  archives: string[];
  radioMessages?: string[];
  radioRemaining?: number;
  explorationPocket?: 'shelter' | 'sublevel';
  smilerClock?: { remaining: number; misses: number; pending?: boolean; version?: number };
  propStates?: Record<string, 'idle' | 'active' | 'open'>;
  remainingLoot?: Record<string, readonly ItemStack[]>;
}

export interface SaveSlot {
  id: string;
  name: string;
  note: string;
  /** 累计游玩秒数 */
  playTime: number;
  createdAt: number;
  updatedAt: number;
  snapshot: SaveSnapshot;
}

export type SaveHealth = 'ok' | 'missing' | 'corrupt';

export function savedMapSize(size: SaveSnapshot['mapSize']): SaveSnapshot['mapSize'] {
  if (!size || ![size.w, size.h].every(value => Number.isInteger(value) && value >= 16 && value <= 80)) return undefined;
  return { w: size.w, h: size.h };
}

function now(): number {
  return Date.now();
}

/** null means storage is unreadable; do not overwrite it with a new empty list. */
function readRaw(): unknown[] | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}
function readAll(): SaveSlot[] { return (readRaw() ?? []).filter(isValidSlot); }

/** 结构校验：拦掉被截断或字段缺失的存档，避免整份数据崩掉 */
function isValidSlot(value: unknown): value is SaveSlot {
  if (!value || typeof value !== 'object') return false;
  const slot = value as Partial<SaveSlot>;
  if (typeof slot.id !== 'string' || slot.id.length === 0) return false;
  if (typeof slot.name !== 'string' || typeof slot.note !== 'string') return false;
  if (![slot.playTime, slot.createdAt, slot.updatedAt].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)) return false;
  if (!slot.snapshot || typeof slot.snapshot !== 'object') return false;

  const snap = slot.snapshot as Partial<SaveSnapshot>;
  if (!Number.isSafeInteger(snap.seed) || typeof snap.levelId !== 'string') return false;
  if (!snap.player || !Number.isFinite(snap.player.x) || !Number.isFinite(snap.player.z)) {
    return false;
  }
  if (getLevel(snap.levelId)?.status !== 'open' || !Number.isFinite(snap.player.yaw) || !Number.isFinite(snap.player.pitch)) return false;
  if (!snap.inventory || !Array.isArray(snap.inventory.slots) || snap.inventory.slots.length > SLOT_COUNT || !Number.isInteger(snap.inventory.selected) || snap.inventory.selected < 0 || snap.inventory.selected >= SLOT_COUNT) return false;
  if (!snap.inventory.slots.every(item => item === null || (!!item && typeof item.id === 'string' && Object.hasOwn(ITEMS,item.id) && Number.isSafeInteger(item.count) && item.count > 0))) return false;
  if (!snap.torch || typeof snap.torch.on !== 'boolean' || !Number.isFinite(snap.torch.charge)) return false;
  if (!snap.quest || typeof snap.quest.id !== 'string' || !Array.isArray(snap.quest.steps) || !snap.quest.steps.every(step => step && typeof step.id === 'string' && Number.isFinite(step.progress) && step.progress >= 0 && typeof step.done === 'boolean')) return false;
  if (!Array.isArray(snap.archives) || !snap.archives.every(id => typeof id === 'string')) return false;
  return true;
}

function writeAll(slots: unknown[]): boolean {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(slots));
    return true;
  } catch {
    return false;
  }
}

export function listSaves(): SaveSlot[] {
  return readAll().sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getSave(id: string): SaveSlot | null {
  return readAll().find((slot) => slot.id === id) ?? null;
}

/**
 * 新建档案。
 *
 * 注意 seed / levelId 是冗余入参：真正持久化的是 `snapshot.seed` 与
 * `snapshot.levelId`，这两个字段只用于调用方自校验，本函数不写入任何槽位字段。
 * 取 seed 一律读 `slot.snapshot.seed`。
 */
export function createSave(input: {
  name: string;
  note: string;
  seed: number;
  levelId: string;
  snapshot: SaveSnapshot;
}): SaveSlot | null {
  if (input.seed !== input.snapshot.seed || input.levelId !== input.snapshot.levelId) return null;
  const slots = readRaw();
  if (!slots) return null;
  // A duplicate ID makes getSave/updateSave ambiguous and deleteSave remove both.
  const occupied = new Set(slots.map(value => value && typeof value === 'object' ? (value as Partial<SaveSlot>).id : undefined));
  const prefix = `save-${now()}-${Math.floor(Math.random() * 1000)}`;
  let id = prefix;
  for (let suffix = 1; occupied.has(id); suffix++) id = `${prefix}-${suffix}`;
  const slot: SaveSlot = {
    id,
    name: input.name.trim() || '未命名档案',
    note: input.note.trim(),
    playTime: 0,
    createdAt: now(),
    updatedAt: now(),
    snapshot: input.snapshot,
  };

  // 写盘之前先按读取时的同一套规则校验：
  // 否则 seed 非整数这类坏档案会「保存成功」，下次 readAll 又被过滤掉，
  // 表现为玩家看到保存成功、档案却凭空消失。
  if (!isValidSlot(slot)) return null;
  if (!writeAll([...slots, slot])) return null;
  return slot;
}

export function updateSave(
  id: string,
  patch: Partial<Pick<SaveSlot, 'name' | 'note' | 'playTime' | 'snapshot'>>,
): boolean {
  const slots = readRaw();
  if (!slots) return false;
  const index = slots.findIndex((slot) => isValidSlot(slot) && slot.id === id);
  if (index < 0) return false;

  const current = slots[index];
  if (!isValidSlot(current)) return false;
  const next = { ...current, ...patch, updatedAt: now() };
  if (!isValidSlot(next)) return false;
  slots[index] = next;
  return writeAll(slots);
}

export function deleteSave(id: string): boolean {
  const all = readRaw();
  if (!all) return false;
  const slots = all.filter((slot) => !isValidSlot(slot) || slot.id !== id);
  if (all.length === slots.length || !writeAll(slots)) return false;
  if (getActiveSaveId() === id) setActiveSave(null);
  return true;
}

export function setActiveSave(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id);
    else localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* 忽略 */
  }
}

export function getActiveSaveId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

/** 存档健康检查：给 UI 显示「已损坏」用 */
export function checkSaveHealth(id: string): SaveHealth {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORE_KEY);
  } catch {
    return 'corrupt';
  }
  if (!raw) return 'missing';
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return 'corrupt';
    const found = parsed.find((s) => (s as SaveSlot)?.id === id);
    if (!found) return 'missing';
    return isValidSlot(found) ? 'ok' : 'corrupt';
  } catch {
    return 'corrupt';
  }
}

/** 把秒数格式化成 时:分:秒 */
export function formatPlayTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatDate(timestamp: number): string {
  const d = new Date(timestamp);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
