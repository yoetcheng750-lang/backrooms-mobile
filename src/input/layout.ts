/**
 * 自定义按键布局：位置、大小、透明度都可调，存 localStorage。
 *
 * 编辑模式下拖动按钮即可；退出编辑后写回并应用。
 */

export interface ButtonLayout {
  /** 相对屏幕的百分比位置（0..1，指中心点） */
  x: number;
  y: number;
  /** 缩放比例 0.7 ~ 1.6 */
  scale: number;
}

export type LayoutMap = Record<string, ButtonLayout>;

export const LAYOUT_KEY = 'backrooms.layout.v1';

/** 默认布局：按 16:9 横屏摆放，互相不重叠 */
export const DEFAULT_LAYOUT: LayoutMap = {
  stick: { x: 0.17, y: 0.74, scale: 1 },
  interact: { x: 0.88, y: 0.5, scale: 1 },
  questPanel: { x: 0.79, y: 0.2, scale: 1 },
  sideBar: { x: 0.045, y: 0.46, scale: 1 },
  hotbar: { x: 0.5, y: 0.93, scale: 1 },
  actions: { x: 0.93, y: 0.8, scale: 1 },
};

const MIN_SCALE = 0.7;
const MAX_SCALE = 1.6;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function loadLayout(): LayoutMap {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return { ...DEFAULT_LAYOUT };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_LAYOUT };

    const result: LayoutMap = { ...DEFAULT_LAYOUT };
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const item = value as Partial<ButtonLayout>;
      if (typeof item.x !== 'number' || typeof item.y !== 'number') continue;
      result[key] = {
        x: clamp(item.x, 0.04, 0.96),
        y: clamp(item.y, 0.06, 0.94),
        scale: clamp(typeof item.scale === 'number' ? item.scale : 1, MIN_SCALE, MAX_SCALE),
      };
    }
    return result;
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayout(layout: LayoutMap): boolean {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
    return true;
  } catch {
    return false;
  }
}

export function resetLayout(): LayoutMap {
  const layout = { ...DEFAULT_LAYOUT };
  saveLayout(layout);
  return layout;
}

/** 把布局写进 DOM：用 CSS 变量驱动位置，避免逐个改 style 触发重排 */
export function applyLayout(layout: LayoutMap): void {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(layout)) {
    root.style.setProperty(`--${key}-x`, `${(value.x * 100).toFixed(2)}%`);
    root.style.setProperty(`--${key}-y`, `${(value.y * 100).toFixed(2)}%`);
    root.style.setProperty(`--${key}-s`, value.scale.toFixed(2));
  }
}

/** 检查布局里是否有明显重叠（返回冲突的键对） */
export function findOverlaps(layout: LayoutMap): Array<[string, string]> {
  const radius: Record<string, number> = {
    stick: 0.13,
    interact: 0.07,
    actions: 0.1,
    hotbar: 0.2,
    questPanel: 0.22,
    sideBar: 0.05,
  };

  const keys = Object.keys(layout).filter((key) => radius[key] !== undefined);
  const conflicts: Array<[string, string]> = [];

  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const a = layout[keys[i]!]!;
      const b = layout[keys[j]!]!;
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      const limit = (radius[keys[i]!]! + radius[keys[j]!]!) * 0.85;
      // 横屏下 y 方向压缩更明显，用 1.6 倍宽容
      if (dx < limit && dy * 1.6 < limit) {
        conflicts.push([keys[i]!, keys[j]!]);
      }
    }
  }

  return conflicts;
}
