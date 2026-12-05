/**
 * 自定义按键布局 v2。
 *
 * v1 把「任务面板 / 图标栏 / 状态卡」也算成了可拖动元素，
 * 结果旧缓存里的归一化坐标被应用到新版结构上，出现
 * 「奔跑键跑到左上角、任务面板飞出屏幕」这类问题。
 *
 * v2 只允许 5 个操作元素拖动，并且存的是**元素中心相对视口的百分比**，
 * 加载时会做边界校验，越界自动拉回安全区。
 */

export interface ButtonLayout {
  x: number;
  y: number;
  scale: number;
}

export type LayoutMap = Record<string, ButtonLayout>;

export const LAYOUT_KEY = 'backrooms.layout.v2';
/** v1 的键，只用于清除，不再读取 */
const LEGACY_KEY = 'backrooms.layout.v1';

/** 只有这些可以拖动 */
export const DRAGGABLE = ['stick', 'interact', 'actions', 'hotbar', 'run'] as const;
export type DraggableKey = (typeof DRAGGABLE)[number];

export const DEFAULT_LAYOUT: LayoutMap = {
  stick: { x: 0.15, y: 0.76, scale: 1 },
  interact: { x: 0.88, y: 0.58, scale: 1 },
  actions: { x: 0.93, y: 0.82, scale: 1 },
  hotbar: { x: 0.5, y: 0.92, scale: 1 },
  run: { x: 0.28, y: 0.72, scale: 1 },
};

/** 每个元素的半尺寸（占视口百分比），用于边界校验 */
const HALF_SIZE: Record<string, { w: number; h: number }> = {
  stick: { w: 0.075, h: 0.14 },
  interact: { w: 0.045, h: 0.09 },
  actions: { w: 0.04, h: 0.14 },
  hotbar: { w: 0.19, h: 0.06 },
  run: { w: 0.04, h: 0.07 },
};

const MIN_SCALE = 0.75;
const MAX_SCALE = 1.5;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 把坐标限制在「元素完整可见」的范围内 */
function clampToViewport(key: string, value: ButtonLayout): ButtonLayout {
  const half = HALF_SIZE[key] ?? { w: 0.05, h: 0.06 };
  return {
    x: clamp(value.x, half.w + 0.01, 1 - half.w - 0.01),
    y: clamp(value.y, half.h + 0.02, 1 - half.h - 0.02),
    scale: clamp(value.scale, MIN_SCALE, MAX_SCALE),
  };
}

export function loadLayout(): LayoutMap {
  // 清掉 v1 的旧数据，避免它再被误用
  try {
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* 忽略 */
  }

  const result: LayoutMap = { ...DEFAULT_LAYOUT };

  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return result;

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return result;

    for (const key of DRAGGABLE) {
      const value = (parsed as Record<string, unknown>)[key];
      if (!value || typeof value !== 'object') continue;
      const item = value as Partial<ButtonLayout>;
      if (typeof item.x !== 'number' || typeof item.y !== 'number') continue;
      if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;

      result[key] = clampToViewport(key, {
        x: item.x,
        y: item.y,
        scale: typeof item.scale === 'number' ? item.scale : 1,
      });
    }
  } catch {
    return result;
  }

  return result;
}

export function saveLayout(layout: LayoutMap): boolean {
  try {
    const safe: LayoutMap = {};
    for (const key of DRAGGABLE) {
      const item = layout[key] ?? DEFAULT_LAYOUT[key]!;
      safe[key] = clampToViewport(key, item);
    }
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(safe));
    return true;
  } catch {
    return false;
  }
}

export function resetLayout(): LayoutMap {
  const layout: LayoutMap = JSON.parse(JSON.stringify(DEFAULT_LAYOUT)) as LayoutMap;
  saveLayout(layout);
  return layout;
}

/** 写进 CSS 变量：只写可拖动的那 5 个 */
export function applyLayout(layout: LayoutMap): void {
  const root = document.documentElement;
  for (const key of DRAGGABLE) {
    const item = layout[key] ?? DEFAULT_LAYOUT[key]!;
    root.style.setProperty(`--${key}-x`, `${(item.x * 100).toFixed(2)}%`);
    root.style.setProperty(`--${key}-y`, `${(item.y * 100).toFixed(2)}%`);
    root.style.setProperty(`--${key}-s`, item.scale.toFixed(2));
  }
}

export interface LayoutIssue {
  key: string;
  kind: 'outside' | 'overlap' | 'invalid';
  detail: string;
}

/**
 * 自检：越界、重叠、非法坐标。
 * 开发者模式里可以直接看到，不用靠截图猜。
 */
export function inspectLayout(layout: LayoutMap): LayoutIssue[] {
  const issues: LayoutIssue[] = [];
  const keys = [...DRAGGABLE];

  for (const key of keys) {
    const item = layout[key];
    if (!item) {
      issues.push({ key, kind: 'invalid', detail: '缺少配置' });
      continue;
    }
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) {
      issues.push({ key, kind: 'invalid', detail: '坐标不是有效数字' });
      continue;
    }

    const half = HALF_SIZE[key]!;
    if (item.x - half.w < 0 || item.x + half.w > 1 || item.y - half.h < 0 || item.y + half.h > 1) {
      issues.push({ key, kind: 'outside', detail: `(${item.x.toFixed(2)}, ${item.y.toFixed(2)}) 超出屏幕` });
    }
  }

  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const a = layout[keys[i]!]!;
      const b = layout[keys[j]!]!;
      const ha = HALF_SIZE[keys[i]!]!;
      const hb = HALF_SIZE[keys[j]!]!;
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      if (dx < ha.w + hb.w && dy < ha.h + hb.h) {
        issues.push({
          key: `${keys[i]}/${keys[j]}`,
          kind: 'overlap',
          detail: '两个控件区域相交',
        });
      }
    }
  }

  return issues;
}
