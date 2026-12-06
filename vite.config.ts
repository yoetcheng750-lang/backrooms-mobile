import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 相对路径兼容 GitHub Pages 子目录和 Capacitor 的本地 HTTPS 服务。
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 1200,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    reporters: 'default',
    // 地图采样类测试（60x76、76x80 多尺寸 × 多种子）单跑 3~7 秒，
    // 并行时会被推到默认 5 秒上限之外，逐个文件加 timeout 容易漏。
    testTimeout: 30_000,
  },
});
