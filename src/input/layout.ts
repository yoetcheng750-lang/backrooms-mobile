/** Coordinates are normalized centers. Default controls use the anchors in style.css. */
export interface ButtonLayout {
  x: number;
  y: number;
  scale: number;
}

export type LayoutMap = Record<string, ButtonLayout>;

export const LAYOUT_KEY = 'backrooms.layout.v2';
export const DRAGGABLE = ['stick', 'interact', 'actions', 'fly', 'hotbar', 'run'] as const;
export type DraggableKey = (typeof DRAGGABLE)[number];

export const DEFAULT_LAYOUT: Readonly<Record<DraggableKey, Readonly<ButtonLayout>>> = {
  stick: { x: 0.15, y: 0.76, scale: 1 },
  interact: { x: 0.88, y: 0.58, scale: 1 },
  actions: { x: 0.93, y: 0.75, scale: 1 },
  // 升降单独一组，放在左侧摇杆上方 —— 挂在 actions 列里会顶出屏幕底部
  fly: { x: 0.09, y: 0.5, scale: 1 },
  hotbar: { x: 0.5, y: 0.92, scale: 1 },
  run: { x: 0.28, y: 0.72, scale: 1 },
};

export const MIN_SCALE = 0.75;
export const MAX_SCALE = 1.5;

function finite(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}

export function normalizeLayout(raw?: unknown): LayoutMap {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const layout: LayoutMap = {};
  for (const key of DRAGGABLE) {
    const fallback = DEFAULT_LAYOUT[key];
    const value = source[key];
    const item = value && typeof value === 'object' ? value as Partial<ButtonLayout> : {};
    // An unchanged v2 default from the short action bar follows the new CSS anchor.
    const legacyActions = key === 'actions' && item.x === 0.93 && item.y === 0.82 && item.scale === 1;
    if (legacyActions) {
      layout[key] = { ...fallback };
      continue;
    }
    layout[key] = {
      x: finite(item.x, fallback.x, 0.04, 0.96),
      y: finite(item.y, fallback.y, 0.06, 0.94),
      scale: finite(item.scale, fallback.scale, MIN_SCALE, MAX_SCALE),
    };
  }
  return layout;
}

export function loadLayout(): LayoutMap {
  try {
    localStorage.removeItem('backrooms.layout.v1');
    return normalizeLayout(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null'));
  } catch {
    return normalizeLayout();
  }
}

export function saveLayout(layout: LayoutMap): boolean {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(normalizeLayout(layout)));
    return true;
  } catch {
    return false;
  }
}

export function resetLayout(): LayoutMap {
  const layout = normalizeLayout();
  saveLayout(layout);
  return layout;
}

function isDefault(key: DraggableKey, item: ButtonLayout): boolean {
  const fallback = DEFAULT_LAYOUT[key];
  return Math.abs(item.x - fallback.x) < 0.000001 &&
    Math.abs(item.y - fallback.y) < 0.000001 && item.scale === fallback.scale;
}

export function applyLayout(layout: LayoutMap, container: HTMLElement | null = document.getElementById('hud')): void {
  for (const key of DRAGGABLE) {
    const el = container?.querySelector<HTMLElement>(`[data-drag="${key}"]`);
    if (!el) continue;
    const item = layout[key] ?? DEFAULT_LAYOUT[key];
    if (isDefault(key, item)) {
      for (const property of ['--control-x', '--control-y', '--control-scale']) el.style.removeProperty(property);
    } else {
      el.style.setProperty('--control-x', `${item.x * 100}%`);
      el.style.setProperty('--control-y', `${item.y * 100}%`);
      el.style.setProperty('--control-scale', String(item.scale));
    }
  }
}

export interface LayoutIssue {
  key: string;
  kind: 'outside' | 'overlap';
  detail: string;
}

/** Inspect rendered rectangles so safe areas, screen size and scale are included. */
export function inspectLayout(container: HTMLElement): LayoutIssue[] {
  const boundary = container.getBoundingClientRect();
  const selector = '[data-drag="stick"], [data-drag="interact"], [data-drag="run"], [data-drag="fly"], ' +
    '.hud-flybar > button, .hud-actions > button, .hud-hotbar > button, .hud-status, .hud-quest, ' +
    '.hud-quest--mini, .hud-icons > button, .hud-tools > button';
  const controls = Array.from(container.querySelectorAll<HTMLElement>(selector))
    .filter((el) => el.getClientRects().length > 0)
    .map((el) => ({
      key: el.getAttribute('aria-label') || el.dataset.drag || el.id || el.className,
      rect: el.getBoundingClientRect(),
    }))
    .filter(({ rect }) => rect.width > 0 && rect.height > 0);
  const issues: LayoutIssue[] = [];
  for (const [index, { key, rect }] of controls.entries()) {
    if (rect.left < boundary.left - 1 || rect.right > boundary.right + 1 ||
        rect.top < boundary.top - 1 || rect.bottom > boundary.bottom + 1) {
      issues.push({ key, kind: 'outside', detail: '控件超出可用区域' });
    }
    for (const other of controls.slice(index + 1)) {
      const width = Math.min(rect.right, other.rect.right) - Math.max(rect.left, other.rect.left);
      const height = Math.min(rect.bottom, other.rect.bottom) - Math.max(rect.top, other.rect.top);
      if (width > 1 && height > 1) {
        issues.push({ key: `${key}/${other.key}`, kind: 'overlap', detail: '两个控件区域相交' });
      }
    }
  }
  return issues;
}
