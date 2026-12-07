import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = 'http://backrooms.test/';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const visible = (page, selector) => page.locator(selector).waitFor({ state: 'visible' });
const hidden = (page, selector) => page.locator(selector).waitFor({ state: 'hidden' });

try {
  const page = await browser.newPage({ viewport: { width: 915, height: 412 }, hasTouch: true });
  // A stable seed keeps the UI fixture out of the chase fixture's initial sightline.
  await page.addInitScript(() => {
    document.addEventListener('click', (event) => {
      if (!event.target.closest('#btnSaveFormOk')) return;
      const originalNow = Date.now;
      const originalRandom = Math.random;
      Date.now = () => 20261205;
      Math.random = () => 0;
      setTimeout(() => { Date.now = originalNow; Math.random = originalRandom; }, 0);
    }, true);
  });
  const errors = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  page.on('console', (message) => {
    if (/Shader Error|INVALID_OPERATION|着色器编译失败/.test(message.text())) {
      errors.push(message.text());
      console.error(message.text());
    }
  });
  // Serve the actual production build, including any optional audio bundled with it.
  await page.route(`${base}**`, async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const path = pathname === '/' ? 'index.html' : pathname.slice(1);
    const contentType = { html: 'text/html', css: 'text/css', js: 'text/javascript', ogg: 'audio/ogg', webp: 'image/webp', glb: 'model/gltf-binary' }[path.split('.').at(-1)];
    if (!contentType) return route.fulfill({ status: 404, body: '' });
    try {
      const body = await readFile(new URL(`../dist/${path}`, import.meta.url));
      return route.fulfill({ contentType, body });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto(base);
  await page.locator('#menu [data-action="settings"]').tap();
  await visible(page, '#settings');
  await page.locator('#btnCloseSettings').tap();
  await visible(page, '#menu');
  await hidden(page, '#settings');
  await page.locator('#menu [data-action="credits"]').tap();
  await page.locator('#credits [data-overlay-close]').tap();
  await visible(page, '#menu');
  await page.locator('#menu [data-action="start"]').tap();
  await page.locator('#saves [data-overlay-close]').tap();
  await visible(page, '#menu');
  await hidden(page, '#saves');

  await page.locator('#menu [data-action="settings"]').tap();
  await page.locator('#qualityGroup [data-quality="low"]').tap();
  await page.locator('#fpsGroup [data-fps="30"]').tap();
  await page.locator('#btnCloseSettings2').tap();
  await page.locator('#menu [data-action="start"]').tap();
  await page.locator('#btnNewSave').tap();
  await page.locator('#btnSaveFormCancel').tap();
  await visible(page, '#saves');
  await page.locator('#btnNewSave').tap();
  await page.locator('#saveName').fill('HUD smoke');
  await page.locator('#btnSaveFormOk').tap();
  await page.locator('#hud').waitFor({ state: 'visible', timeout: 60_000 });
  await hidden(page, '#loading');
  await page.waitForFunction(() => document.querySelector('#view')?.dataset.entityModel === 'tendril');
  console.log('✓ WebGL scene initialized');

  const canvasSize = () => page.locator('#view').evaluate(({ width, height }) => [width, height]);
  assert.deepEqual(await canvasSize(), [1199, 540]);
  const toggle = page.locator('#btnQuestToggle');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  const expandedHeight = (await page.locator('#questPanel').boundingBox()).height;
  await toggle.tap();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await page.waitForFunction((height) => document.querySelector('#questPanel').getBoundingClientRect().height < height - 16, expandedHeight);
  assert.equal(await page.locator('#questList').evaluate((list) => list.inert), true);
  await toggle.tap();
  await page.waitForFunction((height) => document.querySelector('#questPanel').getBoundingClientRect().height >= height - 1, expandedHeight);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');

  for (const [width, height] of [[915, 412], [800, 360], [667, 375], [568, 320], [640, 280], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    const issues = await page.locator('#hud').evaluate((hud) => {
      const entries = [...hud.querySelectorAll('.hud-info, .hud-icons, [data-drag]')].map((el) =>
        [el.dataset.drag ?? el.className, el.getBoundingClientRect()]);
      const bounds = hud.getBoundingClientRect();
      const issues = [];
      for (const [index, [name, rect]] of entries.entries()) {
        if (rect.left < bounds.left - 1 || rect.top < bounds.top - 1 ||
            rect.right > bounds.right + 1 || rect.bottom > bounds.bottom + 1) issues.push(`outside: ${name} ${JSON.stringify(rect)} in ${JSON.stringify(bounds)}`);
        for (const [other, r] of entries.slice(index + 1)) {
          if (rect.left < r.right && rect.right > r.left && rect.top < r.bottom && rect.bottom > r.top) {
            issues.push(`overlap: ${name}/${other}`);
          }
        }
      }
      return issues;
    });
    assert.deepEqual(issues, [], `${width} × ${height} HUD`);
  }
  await page.setViewportSize({ width: 915, height: 412 });
  console.log('✓ Task disclosure and landscape layout');

  for (const mode of ['full', 'compact', 'immersive']) {
    await page.locator('#btnHudTools').tap();
    await page.locator('#btnHudMode').tap();
    await page.locator(`#hudModePanel [data-mode="${mode}"]`).tap();
    assert.equal(await page.locator('#hud').getAttribute('data-mode'), mode);
    for (const selector of ['#stick', '#btnRun', '#btnCrouch', '#btnTorch', '#btnInteract', '#btnHudTools', '#btnSettings']) {
      await visible(page, selector);
    }
    for (const [panel, title] of [['bag', '背包'], ['map', '附近地图'], ['archive', '调查档案']]) {
      if (panel !== 'bag') await page.locator('#btnHudTools').tap();
      await page.locator(`#sideBar [data-panel="${panel}"]`).tap();
      await visible(page, '#hudPanel');
      assert.equal(await page.locator('#hudPanelTitle').textContent(), title);
      if (panel === 'bag') {
        await page.locator('[data-bag-slot="2"]').tap();
        assert.equal(await page.locator('[data-bag-slot="2"]').getAttribute('aria-pressed'), 'true');
      } else if (panel === 'map') {
        assert.equal(await page.locator('.map-grid i').count(), 441);
        assert.equal(await page.locator('.map-grid .player').count(), 1);
      } else {
        assert.match(await page.locator('#hudPanelBody').innerText(), /Bacteria/);
      }
      await page.locator('#btnHudPanelClose').tap();
      await hidden(page, '#hudPanel');
      await visible(page, '#hud');
    }
  }
  console.log('✓ All HUD modes and panels');
  await page.locator('#btnRun').tap();
  await page.locator('#btnCrouch').tap();
  const beforeTorch = await page.locator('#btnTorch').getAttribute('aria-pressed');
  await page.locator('#btnTorch').tap();
  assert.notEqual(await page.locator('#btnTorch').getAttribute('aria-pressed'), beforeTorch);
  await page.locator('#btnSettings').tap();
  await page.locator('#settingsNav [data-tab="control"]').tap();
  await page.locator('#btnLayoutEdit').tap();
  await visible(page, '#layoutEditor');
  assert.equal(await page.locator('#layoutStage [data-drag]').count(), 5);
  assert.equal(await page.locator('#layoutStage [id]').count(), 0);
  await page.locator('#btnLayoutReset').tap();
  await page.locator('#btnLayoutClose').tap();
  await visible(page, '#settings');
  assert.equal(await page.evaluate(() => localStorage.getItem('backrooms.layout.v2')), null);
  await page.locator('#btnLayoutEdit').tap();
  const stage = page.locator('#layoutStage');
  async function moveControl(key, targetX, targetY) {
    const current = await stage.locator(`[data-drag="${key}"]`).boundingBox();
    const target = await stage.boundingBox();
    await page.mouse.move(current.x + current.width / 2, current.y + current.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width * targetX, target.y + target.height * targetY, { steps: 5 });
    await page.mouse.up();
  }
  await moveControl('stick', 0.5, 0.5);
  await moveControl('interact', 0.5, 0.5);
  await page.locator('#btnPresetNew').tap();
  assert.match(await page.locator('#notice').textContent(), /实战区域的控件会重叠/);
  assert.equal(await page.locator('#layoutPresets button').count(), 1);
  await page.locator('#btnLayoutReset').tap();
  await moveControl('interact', 0.5, 0.5);
  await page.locator('#btnPresetNew').tap();
  assert.equal(await page.locator('#layoutPresets button.active').textContent(), '预设 1');
  await page.locator('#btnLayoutSave').tap();
  assert.ok(await page.locator('#layoutEditor').evaluate((el) => el.classList.contains('hidden')), await page.locator('#notice').textContent());
  await visible(page, '#settings');
  const position = await page.evaluate(() => JSON.parse(localStorage.getItem('backrooms.layout.v2')).interact);
  assert.ok(Math.abs(position.x - 0.5) < 0.01 && Math.abs(position.y - 0.5) < 0.01);
  console.log('✓ Centered presets save and genuine overlap is rejected');
  await page.locator('#btnCloseSettings2').tap();
  await page.locator('#btnSettings').tap();
  await page.locator('#settingsNav [data-tab="game"]').tap();
  await page.locator('#btnToMenu').tap();
  await visible(page, '#confirm');
  await page.locator('#btnConfirmOk').tap();
  await visible(page, '#menu');
  await hidden(page, '#hud');
  await hidden(page, '#layoutEditor');
  await hidden(page, '#hudPanel');
  assert.equal(await page.evaluate(() => localStorage.getItem('backrooms.hudMode.v1')), 'immersive');
  const cacheKey = 'v3:lamp:128';
  await page.evaluate(async (key) => {
    const slots = JSON.parse(localStorage.getItem('backrooms.saves.v1'));
    const snapshot = slots[0].snapshot;
    snapshot.seed = 20261205;
    snapshot.inventory.slots[0] = { id: 'battery', count: 2 };
    snapshot.inventory.selected = 0;
    snapshot.torch = { on: false, charge: 0.2 };
    snapshot.archives = ['archive-1'];
    snapshot.quest.steps = [
      { id: 'breakers', done: true, progress: 2 },
      { id: 'mains', done: true, progress: 1 },
      { id: 'escape', done: false, progress: 0 },
    ];
    delete snapshot.propStates;
    localStorage.setItem('backrooms.saves.v1', JSON.stringify(slots));
    // Simulate an old unusable layout without overwriting it in game.
    localStorage.setItem('backrooms.layout.v2', JSON.stringify({
      stick: { x: 0.5, y: 0.5, scale: 1 },
      run: { x: 0.5, y: 0.5, scale: 1 },
    }));
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('backrooms-assets', 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('baked', 'readwrite');
        const corrupt = new Blob(['bad bitmap'], { type: 'image/png' });
        transaction.objectStore('baked').put([corrupt, corrupt, corrupt], key);
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => { db.close(); reject(transaction.error); };
      };
    });
  }, cacheKey);

  await page.reload();
  await page.locator('#menu [data-action="start"]').tap();
  await page.locator('#saveList [data-save]').first().tap();
  await page.locator('#btnContinue').tap();
  await page.locator('#hud').waitFor({ state: 'visible', timeout: 60_000 });
  assert.equal(await page.locator('#hud').getAttribute('data-mode'), 'immersive');
  assert.equal(await page.locator('#btnTorch').getAttribute('aria-pressed'), 'false');
  const stick = await page.locator('#stick').boundingBox();
  const run = await page.locator('#btnRun').boundingBox();
  assert.ok(stick.x + stick.width <= run.x, 'overlapping legacy controls fall back to safe defaults');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('backrooms.layout.v2')).stick.x), 0.5);

  await page.locator('#btnHudTools').tap();
  await page.locator('#hudTools [data-panel="archive"]').tap();
  assert.match(await page.locator('#hudPanelBody').innerText(), /调查档案 #1/);
  await page.locator('#btnHudPanelClose').tap();
  await page.locator('#sideBar > [data-panel="bag"]').tap();
  assert.match(await page.locator('.bag-footer').innerText(), /20%/);
  assert.equal(await page.locator('[data-bag-slot]').count(), 10);
  await page.locator('#btnHudPanelClose').tap();
  await visible(page, '#btnUseHeld');
  await page.locator('#btnUseHeld').tap();
  await page.locator('#sideBar > [data-panel="bag"]').tap();
  assert.match(await page.locator('.bag-footer').innerText(), /70%/);
  assert.match(await page.locator('[data-bag-slot="0"]').innerText(), /×1/);
  await page.locator('[data-discard-supply]').tap();
  assert.match(await page.locator('[data-bag-slot="0"]').innerText(), /空/);
  await page.locator('#btnHudPanelClose').tap();
  await page.locator('#btnSettings').tap();
  await page.locator('#settingsNav [data-tab="game"]').tap();
  await page.locator('#btnToMenu').tap();
  await visible(page, '#confirm');
  await page.locator('#btnConfirmOk').tap();
  await visible(page, '#menu');
  const snapshot = await page.evaluate(() => JSON.parse(localStorage.getItem('backrooms.saves.v1'))[0].snapshot);
  assert.equal(snapshot.propStates['breaker-1'], 'active');
  assert.equal(snapshot.propStates['breaker-2'], 'active');
  assert.equal(snapshot.propStates.mains, 'active');
  assert.equal(snapshot.torch.charge, 0.7);
  assert.equal(snapshot.inventory.slots.length, 10);
  assert.equal(snapshot.inventory.slots[0], null);
  assert.deepEqual(snapshot.archives, ['archive-1']);

  console.log('✓ Settings, cache recovery and old saves');
  // The game stays in the same session while the two higher presets are baked.
  await page.setViewportSize({ width: 960, height: 540 });
  await page.locator('#menu [data-action="start"]').tap();
  await page.locator('#saveList [data-save]').first().tap();
  await page.locator('#btnContinue').tap();
  await page.locator('#hud').waitFor({ state: 'visible', timeout: 60_000 });
  await page.locator('#btnHudTools').tap();
  await page.locator('#btnHudMode').tap();
  await page.locator('#hudModePanel [data-mode="full"]').tap();
  await page.locator('#btnSettings').tap();
  await page.locator('#settingsNav [data-tab="video"]').tap();
  await page.locator('#shadowGroup [data-shadow="high"]').tap();
  await page.locator('#btnCloseSettings2').tap();
  assert.equal(await page.locator('#view').getAttribute('data-shadow-map'), '1536');
  assert.deepEqual(await canvasSize(), [960, 540]);
  console.log('✓ 低画质可独立启用高阴影，画面分辨率保持 540P');
  for (const [quality, expected] of [['medium', [1280, 720]], ['high', [1920, 1080]], ['low', [960, 540]]]) {
    await page.locator('#btnSettings').tap();
    await page.locator('#settingsNav [data-tab="video"]').tap();
    await page.locator(`#qualityGroup [data-quality="${quality}"]`).tap();
    await page.locator('#btnCloseSettings2').tap();
    console.log(`Applying ${quality}`);
    await page.waitForFunction(([width, height]) => {
      const canvas = document.querySelector('#view');
      return !document.querySelector('#hud').classList.contains('hidden') &&
        canvas.width === width && canvas.height === height;
    }, expected, { timeout: 90_000 }).catch(async (error) => {
      const details = await page.evaluate(() => ({
        fail: document.getElementById('err')?.textContent,
        stage: document.getElementById('loadingStage')?.textContent,
        notice: document.getElementById('notice')?.textContent,
        canvas: [document.querySelector('#view').width, document.querySelector('#view').height],
        visible: ['hud', 'settings', 'loading', 'menu'].filter((id) => !document.getElementById(id)?.classList.contains('hidden')),
        errors: Object.entries(localStorage).filter(([key]) => key.includes('error')),
      }));
      console.error(details);
      throw error;
    });
    assert.deepEqual(await canvasSize(), expected);
    console.log(`✓ ${quality}: ${expected.join(' × ')}`);
    assert.equal(await page.locator('#btnTorch').getAttribute('aria-pressed'), 'false');
    assert.match(await page.locator('#questList').innerText(), /找到出口/);
    if (quality === 'high') {
      await page.locator('#btnTorch').tap();
      assert.equal(await page.locator('#btnTorch').getAttribute('aria-pressed'), 'true');
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      if (process.env.BACKROOMS_CAPTURE) {
        await hidden(page, '#levelCard');
        await page.screenshot({ path: join(process.env.BACKROOMS_CAPTURE, 'Backrooms-quality-high-preview.png') });
      }
      await page.locator('#btnTorch').tap();
    }
  }
  assert.deepEqual(errors, []);
  console.log('HUD smoke test passed across 6 landscape sizes, 3 modes, menu, editor, overlays, corrupted cache recovery, save migration, quest disclosure, and live 540P/720P/1080P switching.');
} finally {
  await browser.close();
}
