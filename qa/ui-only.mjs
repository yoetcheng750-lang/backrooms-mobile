/**
 * UI 层回归：不依赖 WebGL，只验证覆盖层开关与存档流程。
 * 游戏内 HUD 的坐标检查见 hud-smoke.mjs（需要 WebGL 2）。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = 'http://backrooms.test/';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const visible = (page, sel) => page.locator(sel).waitFor({ state: 'visible', timeout: 5000 });
const hidden = (page, sel) => page.locator(sel).waitFor({ state: 'hidden', timeout: 5000 });

try {
  const page = await browser.newPage({ viewport: { width: 915, height: 412 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.route(`${base}**`, async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const path = pathname === '/' ? 'index.html' : pathname.slice(1);
    // The separate intro smoke serves video ranges. This suite checks the UI and WebGL error path.
    if (path === 'intro/level0-arrival.mp4') return route.fulfill({ status: 404 });
    const ext = path.split('.').at(-1);
    const type = { html: 'text/html', css: 'text/css', js: 'text/javascript',
                   ogg: 'audio/ogg', png: 'image/png', jpg: 'image/jpeg',
                   mp4: 'video/mp4', webp: 'image/webp', glb: 'model/gltf-binary' }[ext];
    try {
      const body = await readFile(new URL(`../dist/${path}`, import.meta.url));
      return route.fulfill({ contentType: type ?? 'application/octet-stream', body });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });

  await page.addInitScript(() => {
    const nativeContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
      return nativeContext.call(this, type, ...args);
    };
  });
  await page.goto(base);
  await visible(page, '#menu');
  await page.locator('#startup').waitFor({ state: 'detached' });
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'quit');

  // 1. 设置：打开 → 分类切换 → 关闭
  await page.locator('#menu [data-action="settings"]').tap();
  await visible(page, '#settings');
  for (const tab of ['video', 'audio', 'control', 'game', 'dev']) {
    await page.locator(`#settingsNav [data-tab="${tab}"]`).tap();
    await visible(page, `#settingsPanels [data-panel="${tab}"]`);
  }
  await page.locator('#btnCloseSettings').tap();
  await hidden(page, '#settings');
  await visible(page, '#menu');
  console.log('✓ 设置：五个分类可切换，✕ 能关闭');

  // 2. 底部「完成」也能关
  await page.locator('#menu [data-action="settings"]').tap();
  await visible(page, '#settings');
  await page.locator('#btnCloseSettings2').tap();
  await hidden(page, '#settings');
  console.log('✓ 设置：底部「完成」能关闭');

  // 3. 制作人员
  await page.locator('#menu [data-action="credits"]').tap();
  await visible(page, '#credits');
  await page.locator('#credits [data-overlay-close]').tap();
  await hidden(page, '#credits');
  console.log('✓ 制作人员：能开能关');

  // 4. 档案中心
  await page.locator('#menu [data-action="start"]').tap();
  await visible(page, '#saves');
  await page.locator('#saves [data-overlay-close]').tap();
  await hidden(page, '#saves');
  await visible(page, '#menu');
  console.log('✓ 档案中心：返回键生效');

  // 5. 创建存档 → 表单 → 取消
  await page.locator('#menu [data-action="start"]').tap();
  await page.locator('#btnNewSave').tap();
  await visible(page, '#saveForm');
  await page.locator('#btnSaveFormCancel').tap();
  await hidden(page, '#saveForm');
  await visible(page, '#saves');
  console.log('✓ 新建档案：取消能回到列表');

  // 6. 新建档案可选择三张已开放地图
  await page.locator('#btnNewSave').tap();
  await visible(page, '#saveForm');
  const enabledLevels = await page.locator('#formLevels .level-card:not([disabled])').count();
  const totalLevels = await page.locator('#formLevels .level-card').count();
  assert.equal(enabledLevels, 3, `可进入的地图应为 3 张，实际 ${enabledLevels}`);
  assert.ok(totalLevels >= 6, `地图卡片应至少 6 张，实际 ${totalLevels}`);
  console.log(`✓ 地图选择：${totalLevels} 张卡片，${enabledLevels} 张可进入`);

  // Force the no-WebGL path regardless of GPU and shader bake time on the test runner.
  await page.locator('#saveName').fill('UI smoke');
  await page.locator('#btnSaveFormOk').tap();
  await page.waitForFunction(() => document.querySelector('#err')?.textContent?.includes('WebGL 2'));
  await hidden(page, '#loading');
  await visible(page, '#menu');
  console.log('✓ 无 WebGL 时返回菜单并显示错误');

  assert.deepEqual(errors, [], `页面报错：${errors.join(' | ')}`);
  console.log('\n全部通过');
} finally {
  await browser.close();
}
