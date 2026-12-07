import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkSaveHealth, createSave, deleteSave, formatPlayTime, getSave, listSaves,
  updateSave, type SaveSnapshot,
} from './save';
import { LEVELS, openLevels } from './levels';

/** Node 环境没有 localStorage，这里做一个最小实现 */
function installStorage(): void {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, String(value));
    },
  };
  (globalThis as { localStorage?: Storage }).localStorage = storage;
}

const snapshot = (seed: number): SaveSnapshot => ({
  seed,
  levelId: 'level-0',
  player: { x: 4.5, z: 4.5, yaw: 0, pitch: 0 },
  inventory: { slots: [null, null, null, null, null], selected: 0 },
  torch: { on: true, charge: 1 },
  quest: { id: 'level0-main', steps: [] },
  archives: [],
});

describe('存档系统', () => {
  beforeEach(() => {
    installStorage();
    localStorage.clear();
  });

  it('创建后能读回来', () => {
    const slot = createSave({ name: '初次探索', note: '测试', seed: 42, levelId: 'level-0', snapshot: snapshot(42) });
    expect(slot).not.toBeNull();

    const loaded = getSave(slot!.id);
    expect(loaded?.name).toBe('初次探索');
    expect(loaded?.snapshot.seed).toBe(42);
    expect(listSaves()).toHaveLength(1);
  });

  it('可以创建多份互不影响', () => {
    createSave({ name: 'A', note: '', seed: 1, levelId: 'level-0', snapshot: snapshot(1) });
    createSave({ name: 'B', note: '', seed: 2, levelId: 'level-0', snapshot: snapshot(2) });
    expect(listSaves()).toHaveLength(2);
  });

  it('更新会刷新 updatedAt 与内容', async () => {
    const slot = createSave({ name: 'A', note: '', seed: 1, levelId: 'level-0', snapshot: snapshot(1) })!;
    const before = slot.updatedAt;
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(updateSave(slot.id, { playTime: 120, note: '改过了' })).toBe(true);
    const loaded = getSave(slot.id)!;
    expect(loaded.playTime).toBe(120);
    expect(loaded.note).toBe('改过了');
    expect(loaded.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it('删除后列表为空', () => {
    const slot = createSave({ name: 'A', note: '', seed: 1, levelId: 'level-0', snapshot: snapshot(1) })!;
    expect(deleteSave(slot.id)).toBe(true);
    expect(listSaves()).toHaveLength(0);
    expect(getSave(slot.id)).toBeNull();
  });

  it('数据损坏时能识别出来', () => {
    const slot = createSave({ name: 'A', note: '', seed: 1, levelId: 'level-0', snapshot: snapshot(1) })!;
    expect(checkSaveHealth(slot.id)).toBe('ok');

    localStorage.setItem('backrooms.saves.v1', '{坏掉的 JSON');
    expect(checkSaveHealth(slot.id)).toBe('corrupt');

    localStorage.removeItem('backrooms.saves.v1');
    expect(checkSaveHealth(slot.id)).toBe('missing');
  });

  it('结构不合法的存档会被过滤掉', () => {
    localStorage.setItem('backrooms.saves.v1', JSON.stringify([
      { id: 'ok', name: 'A', note: '', playTime: 0, createdAt: 1, updatedAt: 1, snapshot: snapshot(1) },
      { id: 'bad', name: 'B' },
    ]));
    const saves = listSaves();
    expect(saves).toHaveLength(1);
    expect(saves[0]!.id).toBe('ok');
  });

  it('拒绝非法更新并保留原始存档', () => {
    const slot = createSave({ name: 'A', note: '', seed: 1, levelId: 'level-0', snapshot: snapshot(1) })!;
    expect(updateSave(slot.id, { snapshot: snapshot(NaN) })).toBe(false);
    expect(updateSave(slot.id, { playTime: -1 })).toBe(false);
    expect(getSave(slot.id)?.snapshot.seed).toBe(1);
    expect(deleteSave('不存在')).toBe(false);
  });

  it('拒绝覆盖损坏的原始存档数据', () => {
    const raw = '{bad json';
    localStorage.setItem('backrooms.saves.v1', raw);
    expect(createSave({ name: 'A', note: '', seed: 1, levelId: 'level-0', snapshot: snapshot(1) })).toBeNull();
    expect(localStorage.getItem('backrooms.saves.v1')).toBe(raw);
  });
  it('保留同一存档列表中不能识别的旧记录', () => {
    const legacy = { id: 'legacy', unknown: 'preserve' };
    localStorage.setItem('backrooms.saves.v1', JSON.stringify([legacy]));
    const slot = createSave({ name: 'A', note: '', seed: 1, levelId: 'level-0', snapshot: snapshot(1) })!;
    expect(updateSave(slot.id, { note: 'changed' })).toBe(true);
    expect(deleteSave(slot.id)).toBe(true);
    expect(JSON.parse(localStorage.getItem('backrooms.saves.v1')!)).toEqual([legacy]);
  });
  it('拒绝种子或层级与快照不一致的新档案', () => {
    expect(createSave({ name: 'A', note: '', seed: 2, levelId: 'level-0', snapshot: snapshot(1) })).toBeNull();
    expect(createSave({ name: 'B', note: '', seed: 1, levelId: 'level-1', snapshot: snapshot(1) })).toBeNull();
  });

  it('游玩时长格式化', () => {
    expect(formatPlayTime(0)).toBe('00:00');
    expect(formatPlayTime(65)).toBe('01:05');
    expect(formatPlayTime(3725)).toBe('1:02:05');
  });
});

describe('层级表', () => {
  it('三张地图可进入，更大的地图各有独立档案标识', () => {
    expect(openLevels().map((level) => level.id)).toEqual(['level-0', 'level-1', 'level-2']);
    expect(openLevels().map(({ size }) => size.w * size.h)).toEqual([64 * 76, 64 * 72, 76 * 80]);
  });

  it('未完成的层级都标记为 locked', () => {
    const locked = LEVELS.filter((level) => level.status === 'locked');
    expect(locked.length).toBeGreaterThan(0);
    expect(locked.every((level) => level.code.startsWith('LEVEL'))).toBe(true);
  });
});

it('rejects incomplete or invalid core save data without overwriting the raw slot',()=>{
 installStorage(); const invalid={...snapshot(1),levelId:'level-999',torch:undefined};
 const raw=JSON.stringify([{id:'bad',name:'B',note:'',playTime:0,createdAt:1,updatedAt:1,snapshot:invalid}]);
 localStorage.setItem('backrooms.saves.v1',raw); expect(listSaves()).toHaveLength(0); expect(checkSaveHealth('bad')).toBe('corrupt');expect(localStorage.getItem('backrooms.saves.v1')).toBe(raw);
});

it('same timestamp/random never creates duplicate save IDs or deletes another slot', () => {
  installStorage();
  const oldNow=Date.now, oldRandom=Math.random;
  try {
    Date.now=()=>100; Math.random=()=>0;
    const a=createSave({name:'A',note:'',seed:1,levelId:'level-0',snapshot:snapshot(1)})!;
    const b=createSave({name:'B',note:'',seed:1,levelId:'level-0',snapshot:snapshot(1)})!;
    expect(a.id).not.toBe(b.id);
    expect(deleteSave(a.id)).toBe(true);
    expect(getSave(b.id)?.name).toBe('B');
  } finally { Date.now=oldNow; Math.random=oldRandom; }
});
it('rejects non-string item identifiers even when coercible to a real item',()=>{
  installStorage(); const snap=snapshot(1);
  snap.inventory.slots[0]={id:['battery'] as unknown as 'battery',count:1};
  expect(createSave({name:'A',note:'',seed:1,levelId:'level-0',snapshot:snap})).toBeNull();
});
