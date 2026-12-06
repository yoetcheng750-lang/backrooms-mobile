export const QUALITY_PRESETS = {
  low: { label: '低 · 简化阴影', shortEdge: 540, textureSize: 512, lights: 2, fogFar: 52, hdr: false },
  medium: { label: '中 · 720P', shortEdge: 720, textureSize: 1024, lights: 3, fogFar: 70, hdr: false },
  high: { label: '高 · 1080P', shortEdge: 1080, textureSize: 2048, lights: 4, fogFar: 75, hdr: true },
} as const;

export type QualityLevel = keyof typeof QUALITY_PRESETS;
export type QualityPreset = (typeof QUALITY_PRESETS)[QualityLevel];

const SHADOW_PRESETS = {
  low: { map: 0, contact: 0.33, corners: 0.5 },
  medium: { map: 768, contact: 0.62, corners: 0.82 },
  high: { map: 1536, contact: 0.78, corners: 1 },
} as const;

export type ShadowQuality = keyof typeof SHADOW_PRESETS | 'auto';

export interface ShadowSettings {
  map: number;
  contact: number;
  corners: number;
}

export function resolveShadows(value: ShadowQuality, quality: QualityPreset): ShadowSettings {
  const level = value === 'auto' ? quality.shortEdge === 1080 ? 'high' : quality.shortEdge === 720 ? 'medium' : 'low' : value;
  return SHADOW_PRESETS[level];
}

/** Match the display aspect ratio and cap both axes to the GPU's render-target limit. */
export function renderSize(width: number, height: number, shortEdge: number, gpuLimit: number) {
  const scale = Math.min(shortEdge / Math.min(width, height), gpuLimit / Math.max(width, height));
  return {
    width: Math.max(1, Math.floor(width * scale + 1e-6)),
    height: Math.max(1, Math.floor(height * scale + 1e-6)),
  };
}

/** Post-process edge sharpness preset; FXAA remains enabled for all three. */
export type ImageSharpness = 'sharp' | 'standard' | 'soft';
