import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** 优先用环境变量，其次找 playwright 自带的 chromium（本机 /usr/bin/chromium 不存在）。 */
function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  for (const base of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (existsSync(base)) return base;
  }
  const cache = join(process.env.HOME ?? '/root', '.cache/ms-playwright');
  if (existsSync(cache)) {
    for (const dir of readdirSync(cache)) {
      if (!dir.startsWith('chromium-')) continue;
      for (const sub of ['chrome-linux-arm64', 'chrome-linux']) {
        const exe = join(cache, dir, sub, 'chrome');
        if (existsSync(exe)) return exe;
      }
    }
  }
  return 'chromium';
}


import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const server = await createServer({
  root,
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false },
});

let browser;
try {
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Vite did not expose a TCP address');

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || findChromium(),
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });

  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.goto(`http://127.0.0.1:${address.port}/qa/webgl-post-smoke.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__postFxSmokeResult !== undefined, { timeout: 15000 });

  const result = await page.evaluate(() => window.__postFxSmokeResult);
  if (result?.ok !== true) {
    console.error('冒烟失败详情:', JSON.stringify(result, null, 2));
    console.error('pageErrors:', pageErrors);
    console.error('consoleErrors:', consoleErrors);
  }
  assert.equal(result?.ok, true, result?.error || 'WebGL post-processing smoke failed');
  if (result?.skipped) {
    console.log('WebGL post-processing smoke: SKIP（当前宿主无 WebGL2 上下文）');
    console.log(JSON.stringify(result, null, 2));
  } else {
    assert.deepEqual(pageErrors, [], `Browser page errors: ${pageErrors.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `Browser console errors: ${consoleErrors.join(' | ')}`);
    console.log('WebGL post-processing smoke: PASS');
    console.log(JSON.stringify(result, null, 2));
  }
} finally {
  await browser?.close();
  await server.close();
}
