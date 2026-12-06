/**
 * 层级/地图定义。只有 status === 'open' 的层级可以进入。
 */

import type { MazeStyle } from './maze';

interface LevelInfoFields {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly subtitle: string;
  readonly danger: string;
  /** 卡片预览用的配色（不加载图片） */
  readonly tint: string;
}

export type LevelInfo = LevelInfoFields & (
  | { readonly status: 'locked' }
  | { readonly status: 'open'; readonly size: { w: number; h: number }; readonly style: MazeStyle; readonly supplies: number }
);

export type PlayableLevel = Extract<LevelInfo, { status: 'open' }>;

export const LEVELS: readonly LevelInfo[] = [
  {
    id: 'level-0',
    code: 'LEVEL 0',
    name: '大厅',
    subtitle: '黄色墙纸，潮湿地毯，永不停歇的荧光灯',
    danger: '危险',
    status: 'open',
    size: { w: 44, h: 58 },
    style: 'lobby',
    supplies: 8,
    tint: '#8a7434',
  },
  {
    id: 'level-1',
    code: 'LEVEL 1',
    name: '宜居区',
    subtitle: '冷色混凝土仓库，开阔库区和成排立柱',
    danger: '危险',
    status: 'open',
    size: { w: 64, h: 72 },
    style: 'warehouse',
    supplies: 12,
    tint: '#4a4a4c',
  },
  {
    id: 'level-2',
    code: 'LEVEL 2',
    name: '管道噩梦',
    subtitle: '锈色管线与曲折的检修通道',
    danger: '危险',
    status: 'open',
    size: { w: 76, h: 80 },
    style: 'service',
    supplies: 15,
    tint: '#6a4a32',
  },
  {
    id: 'level-3',
    code: 'LEVEL 3',
    name: '电气站',
    subtitle: '大型电气设备与复杂线路',
    danger: '未知',
    status: 'locked',
    tint: '#3a4a52',
  },
  {
    id: 'level-4',
    code: 'LEVEL 4',
    name: '废弃办公室',
    subtitle: '空置办公区，玻璃隔断，无人走廊',
    danger: '未知',
    status: 'locked',
    tint: '#5a5a4a',
  },
  {
    id: 'level-5',
    code: 'LEVEL 5',
    name: '恐怖旅馆',
    subtitle: '复古酒店，昏暗客房，空间循环',
    danger: '未知',
    status: 'locked',
    tint: '#4a3020',
  },
];

export function getLevel(id: string): LevelInfo | undefined {
  return LEVELS.find((level) => level.id === id);
}

export function openLevels(): PlayableLevel[] {
  return LEVELS.filter((level) => level.status === 'open');
}

export function questIdFor(level: PlayableLevel): string {
  return `${level.id.replace('-', '')}-main`;
}
