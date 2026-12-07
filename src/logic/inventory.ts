/**
 * 背包与道具。数据驱动，容量有限，支持堆叠。
 */

export type ItemId = 'flashlight' | 'battery' | 'almond_water' | 'key' | 'keycard' | 'archive' | 'chocolate' | 'wrench' | 'power_cell';

export interface ItemDef {
  readonly id: ItemId;
  readonly name: string;
  /** 短名，物品栏格子用 */
  readonly short: string;
  /** 最大堆叠数 */
  readonly stack: number;
  /** 能否主动使用 */
  readonly usable: boolean;
  /** 使用一次消耗几个 */
  readonly consume: number;
}

export const ITEMS: Record<ItemId, ItemDef> = {
  power_cell: { id: 'power_cell', name: '任务电池', short: '供电', stack: 12, usable: false, consume: 0 },
  chocolate: { id: 'chocolate', name: '巧克力棒', short: '巧克力', stack: 4, usable: true, consume: 1 },
  wrench: { id: 'wrench', name: '重型管钳', short: '管钳', stack: 1, usable: false, consume: 0 },
  flashlight: { id: 'flashlight', name: '手电筒', short: '手电', stack: 1, usable: true, consume: 0 },
  battery: { id: 'battery', name: '电池', short: '电池', stack: 4, usable: true, consume: 1 },
  almond_water: { id: 'almond_water', name: '杏仁水', short: '杏仁', stack: 3, usable: true, consume: 1 },
  key: { id: 'key', name: '钥匙', short: '钥匙', stack: 1, usable: false, consume: 0 },
  keycard: { id: 'keycard', name: '门禁卡', short: '门禁', stack: 1, usable: false, consume: 0 },
  archive: { id: 'archive', name: '调查档案', short: '档案', stack: 9, usable: false, consume: 0 },
};

export interface ItemStack {
  id: ItemId;
  count: number;
}

export interface InventoryState {
  /** 固定槽位，null 表示空格 */
  slots: Array<ItemStack | null>;
  /** 当前选中的槽位下标 */
  selected: number;
}

export const SLOT_COUNT = 10;
export const HOTBAR_PAGE_SIZE = 5;
/** Keep the visible five-slot HUD aligned with the selected backpack page. */
export function hotbarPageStart(inv: InventoryState): number {
  return Math.floor(inv.selected / HOTBAR_PAGE_SIZE) * HOTBAR_PAGE_SIZE;
}
/** Protect progression items and the separately managed flashlight equipment. */
export function canDiscard(id: ItemId): boolean {
  return !['power_cell', 'wrench', 'archive', 'key', 'keycard', 'flashlight'].includes(id);
}
export function discardSelected(inv: InventoryState): ItemStack | null {
  const stack = selectedItem(inv);
  return stack && canDiscard(stack.id) ? dropSelected(inv) : null;
}

/** 手电电量（0..1），单独存在，不占背包格 */
export interface TorchState {
  on: boolean;
  charge: number;
}

export function createInventory(): InventoryState {
  return { slots: new Array(SLOT_COUNT).fill(null), selected: 0 };
}

export function createTorch(): TorchState {
  return { on: true, charge: 1 };
}

/** 加物品，返回实际加进去的数量（背包满时可能少于请求值） */
export function addItem(inv: InventoryState, id: ItemId, count = 1): number {
  // 负数或非有限数会产生负的 take，把已有堆叠减掉并返回负数；
  // 这里直接拒绝，添加操作只接受正整数。
  if (!Number.isSafeInteger(count) || count <= 0 || !Object.hasOwn(ITEMS, id)) return 0;
  const def = ITEMS[id];
  const wanted = count;
  let remaining = wanted;

  // 先叠到已有的未满堆
  for (const slot of inv.slots) {
    if (!slot || slot.id !== id) continue;
    if (slot.count >= def.stack) continue;
    const take = Math.min(def.stack - slot.count, remaining);
    slot.count += take;
    remaining -= take;
    if (remaining <= 0) return wanted;
  }

  // 再找空格
  for (let i = 0; i < inv.slots.length; i += 1) {
    if (inv.slots[i]) continue;
    const take = Math.min(def.stack, remaining);
    inv.slots[i] = { id, count: take };
    remaining -= take;
    if (remaining <= 0) return wanted;
  }

  return wanted - remaining;
}

/** 移除指定数量，返回是否全部移除成功 */
export function removeItem(inv: InventoryState, id: ItemId, count = 1): boolean {
  // 负数会让下面的循环"减去负数"变成加物品；小数会留下 count 为小数的碎堆。
  if (!Number.isSafeInteger(count) || count <= 0 || !Object.hasOwn(ITEMS, id)) return false;
  const want = count;
  if (!hasItem(inv, id, want)) return false;
  let need = want;
  for (let i = 0; i < inv.slots.length; i += 1) {
    const slot = inv.slots[i];
    if (!slot || slot.id !== id) continue;
    const take = Math.min(slot.count, need);
    slot.count -= take;
    need -= take;
    if (slot.count <= 0) inv.slots[i] = null;
    if (need <= 0) return true;
  }
  return need <= 0;
}

export function countItem(inv: InventoryState, id: ItemId): number {
  return inv.slots.reduce((sum, slot) => (slot?.id === id ? sum + slot.count : sum), 0);
}

export function hasItem(inv: InventoryState, id: ItemId, count = 1): boolean {
  return countItem(inv, id) >= count;
}

/** 丢弃当前选中的一整格 */
export function dropSelected(inv: InventoryState): ItemStack | null {
  const slot = inv.slots[inv.selected];
  if (!slot) return null;
  inv.slots[inv.selected] = null;
  return slot;
}

/** 切换快捷栏，dir = ±1 */
export function cycleSlot(inv: InventoryState, dir: number): number {
  const total = inv.slots.length;
  if (!total || !Number.isSafeInteger(dir)) return inv.selected;
  inv.selected = ((inv.selected + dir) % total + total) % total;
  return inv.selected;
}

/** 选中某个槽位 */
export function selectSlot(inv: InventoryState, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= inv.slots.length) return;
  inv.selected = index;
}

export function selectedItem(inv: InventoryState): ItemStack | null {
  return inv.slots[inv.selected] ?? null;
}
