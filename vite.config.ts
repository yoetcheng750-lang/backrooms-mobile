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
  },
});
