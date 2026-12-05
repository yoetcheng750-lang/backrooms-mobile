export const QUALITY_PRESETS = {
  low: { label: '低 · 简化阴影', shortEdge: 540, textureSize: 512, lights: 2, fogFar: 27, shadowSize: 0, hdr: false },
  medium: { label: '中 · 720P', shortEdge: 720, textureSize: 1024, lights: 4, fogFar: 38, shadowSize: 0, hdr: false },
  high: { label: '高 · 1080P', shortEdge: 1080, textureSize: 2048, lights: 5, fogFar: 47, shadowSize: 768, hdr: true },
} as const;

export type QualityLevel = keyof typeof QUALITY_PRESETS;
export type QualityPreset = (typeof QUALITY_PRESETS)[QualityLevel];

/** Match the display aspect ratio and cap both axes to the GPU's render-target limit. */
export function renderSize(width: number, height: number, shortEdge: number, gpuLimit: number) {
  const scale = Math.min(shortEdge / Math.min(width, height), gpuLimit / Math.max(width, height));
  return {
    width: Math.max(1, Math.floor(width * scale + 1e-6)),
    height: Math.max(1, Math.floor(height * scale + 1e-6)),
  };
}
