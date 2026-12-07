/**
 * 成就系统：纯数据 + 纯判定，不碰 DOM 和 three。
 *
 * 每个成就只描述「什么时候解锁」，解锁后的提示与音效由主循环负责。
 */

export type AchievementId =
  | 'first-step'
  | 'first-loot'
  | 'first-hide'
  | 'first-shaft'
  | 'first-scare'
  | 'first-power'
  | 'first-escape'
  | 'nightmare-banished'
  | 'last-stand';

export interface AchievementDef {
  readonly id: AchievementId;
  readonly name: string;
  readonly note: string;
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'first-step', name: '第一次行走', note: '在这层走廊里迈出第一步' },
  { id: 'first-loot', name: '第一次搜寻', note: '打开第一个容器' },
  { id: 'first-hide', name: '屏住呼吸', note: '第一次躲进墙洞里' },
  { id: 'first-shaft', name: '握紧管钳', note: '第一次拿起重型管钳' },
  { id: 'first-scare', name: '它看见你了', note: '第一次被实体追逐' },
  { id: 'first-power', name: '通电', note: '第一次恢复供电' },
  { id: 'first-escape', name: '逃出生天', note: '第一次离开一层' },
  { id: 'nightmare-banished', name: '盯回去', note: '第一次盯散梦魇' },
  { id: 'last-stand', name: '我还不能在这里倒下', note: '首次在未被击中时达到 190 BPM，触发生存意志' },
];

export function achievementById(id: AchievementId): AchievementDef {
  return ACHIEVEMENTS.find((item) => item.id === id) ?? ACHIEVEMENTS[0]!;
}

/** 一局里发生过的事件，用来喂给解锁判定 */
export interface AchievementSignals {
  /** 累计水平移动距离（米） */
  readonly travelled: number;
  readonly openedContainers: number;
  readonly hidInNiche: boolean;
  readonly pickedWrench: boolean;
  readonly chasedByEntity: boolean;
  readonly restoredPower: boolean;
  readonly escapedLevel: boolean;
  readonly banishedNightmare: boolean;
  readonly survivalWill: boolean;
}

/** 判断这一帧有哪些成就应该解锁（已经解锁过的由调用方过滤） */
export const FIRST_STEP_METERS = 10;

export function evaluateAchievements(signals: AchievementSignals): AchievementId[] {
  const out: AchievementId[] = [];
  if (signals.travelled >= FIRST_STEP_METERS) out.push('first-step');
  if (signals.openedContainers >= 1) out.push('first-loot');
  if (signals.hidInNiche) out.push('first-hide');
  if (signals.pickedWrench) out.push('first-shaft');
  if (signals.chasedByEntity) out.push('first-scare');
  if (signals.restoredPower) out.push('first-power');
  if (signals.escapedLevel) out.push('first-escape');
  if (signals.banishedNightmare) out.push('nightmare-banished');
  if (signals.survivalWill) out.push('last-stand');
  return out;
}

const STORE_KEY = 'backrooms.achievements.v1';

/** 已解锁的成就 id 集合（跨局保留） */
export function loadUnlocked(): Set<AchievementId> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]');
    if (!Array.isArray(raw)) return new Set();
    const valid = new Set(ACHIEVEMENTS.map((item) => item.id));
    return new Set(raw.filter((id): id is AchievementId => typeof id === 'string' && valid.has(id as AchievementId)));
  } catch {
    return new Set();
  }
}

export function saveUnlocked(ids: ReadonlySet<AchievementId>): boolean {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify([...ids]));
    return true;
  } catch {
    return false;
  }
}
