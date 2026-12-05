/**
 * 层级/地图定义。只有 status === 'open' 的层级可以进入。
 */

export interface LevelInfo {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly subtitle: string;
  readonly danger: string;
  readonly status: 'open' | 'locked';
  /** 卡片预览用的配色（不加载图片） */
  readonly tint: string;
}

export const LEVELS: readonly LevelInfo[] = [
  {
    id: 'level-0',
    code: 'LEVEL 0',
    name: '大厅',
    subtitle: '黄色墙纸，潮湿地毯，永不停歇的荧光灯',
    danger: '危险',
    status: 'open',
    tint: '#8a7434',
  },
  {
    id: 'level-1',
    code: 'LEVEL 1',
    name: '宜居区',
    subtitle: '混凝土仓库与地下停车场，间歇性停电',
    danger: '未知',
    status: 'locked',
    tint: '#4a4a4c',
  },
  {
    id: 'level-2',
    code: 'LEVEL 2',
    name: '管道噩梦',
    subtitle: '狭窄通道与高温管道，环境伤害',
    danger: '未知',
    status: 'locked',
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

export function openLevels(): LevelInfo[] {
  return LEVELS.filter((level) => level.status === 'open');
}
