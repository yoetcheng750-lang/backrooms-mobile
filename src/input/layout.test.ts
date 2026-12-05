import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT, LAYOUT_KEY, loadLayout, normalizeLayout, resetLayout, saveLayout,
} from './layout';

function installStorage(): void {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: Storage }).localStorage = {
    get length() { return store.size; },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    removeItem: (key) => { store.delete(key); },
    setItem: (key, value) => { store.set(key, String(value)); },
  };
}

describe('按键布局', () => {
  beforeEach(() => {
    installStorage();
    localStorage.clear();
  });

  it('旧动作按钮默认坐标随新版布局更新，用户自定义坐标保留', () => {
    const actions = normalizeLayout({ actions: { x: 0.93, y: 0.82, scale: 1 } }).actions;
    expect(actions).toEqual(DEFAULT_LAYOUT.actions);
    expect(normalizeLayout({ actions: { x: 0.9, y: 0.82, scale: 1 } }).actions?.y).toBe(0.82);
  });

  it('没有存档时返回默认布局', () => {
    expect(loadLayout()).toEqual(DEFAULT_LAYOUT);
  });

  it('保存后能读回', () => {
    const layout = { ...DEFAULT_LAYOUT, stick: { x: 0.3, y: 0.6, scale: 1.2 } };
    expect(saveLayout(layout)).toBe(true);
    const loaded = loadLayout();
    expect(loaded.stick!.x).toBeCloseTo(0.3);
    expect(loaded.stick!.scale).toBeCloseTo(1.2);
  });

  it('越界数值会被夹住', () => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ stick: { x: 5, y: -3, scale: 9 } }));
    const loaded = loadLayout();
    expect(loaded.stick!.x).toBeLessThanOrEqual(0.96);
    expect(loaded.stick!.y).toBeGreaterThanOrEqual(0.06);
    expect(loaded.stick!.scale).toBeLessThanOrEqual(1.6);
  });

  it('损坏的 JSON 回退到默认值', () => {
    localStorage.setItem(LAYOUT_KEY, '{不是 JSON');
    expect(loadLayout()).toEqual(DEFAULT_LAYOUT);
  });

  it('恢复默认会清掉自定义', () => {
    saveLayout({ ...DEFAULT_LAYOUT, stick: { x: 0.9, y: 0.9, scale: 1 } });
    const reset = resetLayout();
    expect(reset.stick!.x).toBe(DEFAULT_LAYOUT.stick!.x);
    expect(loadLayout().stick!.x).toBe(DEFAULT_LAYOUT.stick!.x);
  });

  it('编辑独立副本时不会改动默认布局', () => {
    const draft = normalizeLayout(DEFAULT_LAYOUT);
    draft.stick!.x = 0.4;
    expect(loadLayout()).toEqual(DEFAULT_LAYOUT);
    expect(draft.stick!.x).not.toBe(DEFAULT_LAYOUT.stick.x);
  });

  it('只保留支持的布局项，非法数字回退到默认值', () => {
    const layout = normalizeLayout({
      stick: { x: Infinity, y: 0.6, scale: NaN },
      questPanel: { x: 0.1, y: 0.1, scale: 1 },
    });
    expect(layout.stick).toEqual({ ...DEFAULT_LAYOUT.stick, y: 0.6 });
    expect(layout.questPanel).toBeUndefined();
  });

  it('预设和读档使用相同的缩放边界', () => {
    const layout = normalizeLayout({ actions: { x: 0.9, y: 0.8, scale: 1.6 } });
    expect(layout.actions!.scale).toBe(1.5);
    expect(saveLayout(layout)).toBe(true);
    expect(loadLayout()).toEqual(layout);
  });

  it('旧版 v1 布局会被清除，不污染新版', () => {
    localStorage.setItem('backrooms.layout.v1', JSON.stringify({ questPanel: { x: 0.01, y: 0.01, scale: 1 } }));
    loadLayout();
    expect(localStorage.getItem('backrooms.layout.v1')).toBeNull();
    // v1 里的 questPanel 不会出现在 v2 布局里
    expect(loadLayout().questPanel).toBeUndefined();
  });
});
