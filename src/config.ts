/** Central gameplay and presentation tuning. Keep behavior changes data-only where possible. */
/**
 * 难度档位：每档只覆盖少数关键参数，其余沿用 GAME_CONFIG。
 * 数值改动集中在这里，玩起来的手感差异主要来自刷新保护、追逐速度与容错时间。
 */
export type DifficultyId = 'calm' | 'standard' | 'nightmare';

export interface DifficultyPreset {
  readonly id: DifficultyId;
  readonly label: string;
  readonly note: string;
  readonly graceSeconds: number;
  readonly spawnProtectionSeconds: number;
  /** 实体速度倍率（追逐与巡逻同时缩放，保留各怪物的相对差异） */
  readonly speedScale: number;
  /** 实体感知半径倍率（视野与听觉同时缩放） */
  readonly senseScale: number;
  readonly escapeSeconds: number;
  readonly steamDamagePerSecond: number;
  readonly chaseSanityDrainPerSecond: number;
  /** 理智消耗速度倍率（1 = 原速） */
  readonly sanityDrain: number;
}

export const DIFFICULTIES: Readonly<Record<DifficultyId, DifficultyPreset>> = {
  calm: {
    id: 'calm',
    label: '低 · 巡夜',
    note: '保护 120 秒，追得慢，容错高',
    graceSeconds: 120,
    spawnProtectionSeconds: 6,
    speedScale: 0.9,
    senseScale: 0.8,
    escapeSeconds: 60,
    steamDamagePerSecond: 0.25,
    chaseSanityDrainPerSecond: 0.01,
    sanityDrain: 0.6,
  },
  standard: {
    id: 'standard',
    label: '中 · 标准',
    note: '原始参数',
    graceSeconds: 60,
    spawnProtectionSeconds: 4,
    speedScale: 1,
    senseScale: 1,
    escapeSeconds: 60,
    steamDamagePerSecond: 0.25,
    chaseSanityDrainPerSecond: 0.03,
    sanityDrain: 1,
  },
  nightmare: {
    id: 'nightmare',
    label: '高 · 噩梦',
    note: '保护 20 秒，追得快，理智掉得凶',
    graceSeconds: 20,
    spawnProtectionSeconds: 2,
    // 只比玩家冲刺（5.4）略慢一点：原地对拼必死，绕拐角才有机会
    speedScale: 1.06,
    senseScale: 1.22,
    escapeSeconds: 60,
    steamDamagePerSecond: 0.25,
    chaseSanityDrainPerSecond: 0.06,
    sanityDrain: 1.5,
  },
};

export const GAME_CONFIG = {
  operations: {
    batteriesRequired: 3,
    shutterSeconds: 15,
    // 兜底值（实际按难度取 DIFFICULTIES[*].escapeSeconds）
    escapeSeconds: 60,
    lightSeconds: 42,
    lightRecharge: 25,
    valveSeconds: 30,
    steamReach: 7,
    steamWallInset: 0.32,
    steamLaneHalfWidth: 0.73,
    // 11 秒普通周期 / 9 秒应急周期，每次有效喷射连续 4 秒。
    steamCycleSeconds: 11,
    steamEmergencyCycleSeconds: 9,
    steamCycleStep: 0.8,
    steamPhaseOffset: 1.81,
    steamPressureTail: 6.6,
    steamWarningTail: 5.2,
    steamJetTail: 1.2,
  },
  encounter: {
    graceSeconds: 60,
    spawnRadiusMeters: 20,
    spawnToleranceMeters: 2,
    respawnMaxMeters: 50,
    retryClearanceMeters: 8,
    hideExitClearanceMeters: 7,
    spawnProtectionSeconds: 4,
    minimumSpawnMeters: 17,
    minimumSpawnWithFacingMeters: 20,
    maximumSpawnWithoutFacingMeters: 27,
  },
  entity: {
    patrolSpeed: 1.3,
    chaseSpeed: 4.65,
    sightRadius: 20,
    hearingRadius: 24,
    grabRadius: 1.5,
    alertDecay: 0.28,
    investigateThreshold: 0.35,
    chaseThreshold: 0.85,
    repathInterval: 0.42,
    memoryTime: 4,
    directPursuitRange: 15,
    hound: { hearingRadius: 40, sightRadius: 13, patrolSpeed: 1.65, chaseSpeed: 4.95, investigateThreshold: 0.22 },
    skinstealer: { hearingRadius: 22, sightRadiusLit: 18, sightRadiusDark: 25, memoryTime: 6 },
  },
  steam: {
    visualUpdateEpsilon: 0.025,
    plumeCount: 7,
    opacity: 0.21,
  },
  post: {
    analogLobby: 0.075,
    analogOther: 0.045,
    ambientPowered: 0.105,
    ambientUnpowered: 0.065,
    exposurePowered: 0.96,
    exposureUnpowered: 0.91,
    stressExposureLoss: 0.09,
    vignetteStrength: 0.24,
    grainStrength: 0.0009,
    scanlineStrength: 0.0008,
    warmGrade: 0.045,
    /** 镜头色差强度：0 = 关，1 = 强烈红绿描边（约 4 像素错位） */
    aberration: 0.55,
    torchIntensity: 36,
    torchDistance: 19,
    torchAngle: 0.357,
  },
} as const;
