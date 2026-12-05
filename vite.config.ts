import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 相对 base：GitHub Pages 子路径（/backrooms-mobile/）与本地 file:// 都能跑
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
  },
});
