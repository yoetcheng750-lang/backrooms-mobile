/**
 * 无头真跑测试：起静态服务器 → Chromium 打开 → 抓 console/pageerror → 点「进入」→ 截图。
 * 用法：node tools/headless-check.mjs [url]
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const ROOT = new URL('../dist/', import.meta.url).pathname;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let file = normalize(join(ROOT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end();
    return;
  }
  if (url.pathname.endsWith('/')) file = join(file, 'index.html');
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = process.env.TARGET_URL ?? `http://127.0.0.1:${port}/`;

const outDir = new URL('../.artifacts/', import.meta.url).pathname;
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({
  args: [
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage',
  ],
});
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

const logs = [];
page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
page.on('requestfailed', (req) => logs.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText}`));

await page.goto(base, { waitUntil: 'networkidle', timeout: 30000 });
await page.waitForTimeout(1500); // 给 SwiftShader 一点初始化时间

const webgl = await page.evaluate(() => {
  const withOptions = document.createElement('canvas');
  const gl2 = withOptions.getContext('webgl2', {
    alpha: false, antialias: false, powerPreference: 'high-performance',
  });
  const gl = gl2;
  return {
    webgl2: Boolean(gl),
    webgl2WithOptions: Boolean(gl2),
    renderer: gl ? gl.getParameter(gl.RENDERER) : null,
    bootTip: document.getElementById('bootTip')?.textContent ?? null,
    btnText: document.getElementById('btnEnter')?.textContent ?? null,
    btnDisabled: document.getElementById('btnEnter')?.disabled ?? null,
    meta: document.getElementById('meta')?.textContent ?? null,
    err: document.getElementById('err')?.textContent ?? null,
  };
});

const shot = async (name) => {
  try {
    await page.screenshot({ path: join(outDir, name), timeout: 8000 });
    return true;
  } catch (e) {
    logs.push(`[screenshot-failed] ${name}: ${e.message.split('\n')[0]}`);
    return false;
  }
};
await shot('01-boot.png');

// 点「进入」
await page.click('#btnEnter', { timeout: 10000 }).catch((e) => logs.push(`[click-failed] ${e.message}`));
await page.waitForTimeout(1500);
const after = await page.evaluate(() => ({
  bootHidden: document.getElementById('boot')?.classList.contains('hidden') ?? null,
  err: document.getElementById('err')?.textContent ?? null,
  meta: document.getElementById('meta')?.textContent ?? null,
  canvasSize: (() => {
    const c = document.getElementById('view');
    return c ? `${c.width}x${c.height}` : null;
  })(),
}));

await shot('02-ingame.png');

// 模拟走两秒，看实体和 HUD 是否动起来
await page.keyboard.down('KeyW');
await page.waitForTimeout(2000);
await page.keyboard.up('KeyW');
await shot('03-moving.png');

const moving = await page.evaluate(() => ({
  meta: document.getElementById('meta')?.textContent ?? null,
  err: document.getElementById('err')?.textContent ?? null,
}));

const report = { url: base, webgl, afterStart: after, afterMove: moving, logs };
await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');

console.log(JSON.stringify(report, null, 2));

await browser.close();
server.close();
