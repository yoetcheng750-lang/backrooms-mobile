import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { CELL_SIZE_METERS, generate, isWalkable } from '../src/logic/maze.ts';

const base = 'http://backrooms.test/';
const saveKey = 'backrooms.saves.v1';
const seed = 20261205;
const grid = generate(seed, { w: 44, h: 58 });
let start;
for (let y = 1; y < grid.h - 1 && !start; y += 1) {
  for (let x = 1; x < grid.w - 9 && !start; x += 1) {
    if (Array.from({ length: 9 }, (_, index) => isWalkable(grid, x + index, y)).every(Boolean)) {
      start = { x: (x + 0.5) * CELL_SIZE_METERS, z: (y + 0.5) * CELL_SIZE_METERS, yaw: 0, pitch: 0 };
    }
  }
}
assert.ok(start, 'test map has an open corridor');
const slot = {
  id: 'movement-test', name: 'Movement test', note: '', createdAt: 1, updatedAt: 1, playTime: 0,
  snapshot: {
    seed, levelId: 'level-0', player: start, inventory: { slots: [null, null, null, null, null], selected: 0 },
    torch: { on: true, charge: 1 }, quest: { id: 'level0-main', steps: [] }, archives: [],
  },
};

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 915, height: 412 }, hasTouch: true });
const cdp = await page.context().newCDPSession(page);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (/Shader Error|INVALID_OPERATION/.test(message.text())) errors.push(message.text());
});
const pick = (selector) => page.locator(selector);
const waitVisible = (selector) => pick(selector).waitFor({ state: 'visible', timeout: 60_000 });
const center = async (selector, id, offset = 0) => {
  const { x, y, width, height } = await pick(selector).boundingBox();
  return { id, x: x + width / 2, y: y + height / 2 + offset };
};
const touch = (type, touchPoints = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
const stamina = () => pick('#staminaBar').evaluate((bar) => parseFloat(bar.style.width));
const snapshot = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key))[0], saveKey);
const startSave = async () => {
  await pick('#menu [data-action="start"]').tap();
  await pick('#saveList [data-save]').first().tap();
  await pick('#btnContinue').tap();
  await waitVisible('#hud');
};

try {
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
  await page.addInitScript(({ saveKey, slot }) => {
    localStorage.setItem(saveKey, JSON.stringify([slot]));
    localStorage.setItem('backrooms.settings.v1', JSON.stringify({ quality: 'low', fpsCap: 30 }));
    const start = AudioBufferSourceNode.prototype.start;
    const stop = AudioBufferSourceNode.prototype.stop;
    window.stepAudio = { play: [], stop: [] };
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration <= 0.2 && args.length === 3) window.stepAudio.play.push(args[2]);
      return start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function (...args) {
      if (this.buffer?.duration <= 0.2) window.stepAudio.stop.push(args[0]);
      return stop.apply(this, args);
    };
  }, { saveKey, slot });
  await page.goto(base + "?w=44&h=58");
  await startSave();

  for (const [width, height] of [[915, 412], [640, 280]]) {
    await page.setViewportSize({ width, height });
    const boxes = await page.evaluate(() => {
      const controls = [...document.querySelectorAll('#hud .hud-actions button, #btnInteract, .hud-icons, .hud-hotbar')];
      return controls.map((node) => ({ id: node.id || node.className, ...node.getBoundingClientRect().toJSON() }));
    });
    for (const [index, box] of boxes.entries()) {
      assert.ok(box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= width &&
        box.top >= 0 && box.bottom <= height, `${box.id} at ${width}×${height}`);
      for (const other of boxes.slice(index + 1)) {
        assert.ok(box.right <= other.left + 0.1 || box.left >= other.right - 0.1 ||
          box.bottom <= other.top + 0.1 || box.top >= other.bottom - 0.1, `${box.id} / ${other.id} overlap`);
      }
    }
    const [torch, crouch, menu] = ['btnTorch', 'btnCrouch', 'btnHudToMenu'].map((id) => boxes.find((box) => box.id === id));
    assert.ok(torch.top < crouch.top && crouch.bottom < menu.top);
  }
  console.log('✓ 915×412 和 640×280 的竖排按钮完整可点');

  const stick = await center('#stick', 1);
  const full = { ...stick, y: stick.y - 45 };
  const runBtn = await center('#btnRun', 2);
  assert.equal(await pick('#btnRun').getAttribute('aria-pressed'), 'true');
  await pick('#btnRun').tap(); // walk before testing manual sprint toggles
  await touch('touchStart', [stick]);
  await touch('touchMove', [full]);
  await page.waitForFunction(() => window.stepAudio.play.length > 0);
  assert.equal(await stamina(), 100);
  assert.equal(await pick('#btnRun').evaluate((node) => node.classList.contains('on')), false);
  await touch('touchStart', [full, runBtn]);
  await touch('touchEnd');
  assert.equal(await pick('#btnRun').getAttribute('aria-pressed'), 'true');
  await touch('touchStart', [stick]);
  await touch('touchMove', [full]);
  await page.waitForFunction(() => parseFloat(document.getElementById('staminaBar').style.width) <= 94);
  assert.equal(await pick('#btnRun').evaluate((node) => node.classList.contains('on')), true);
  const afterRun = await stamina();

  await touch('touchStart', [full, runBtn]);
  await touch('touchEnd');
  await page.waitForFunction(() => !document.getElementById('btnRun').classList.contains('on'));
  await touch('touchStart', [stick]);
  await touch('touchMove', [full]);
  await page.waitForFunction((value) => parseFloat(document.getElementById('staminaBar').style.width) > value, afterRun);
  await touch('touchEnd');
  const samples = await page.evaluate(() => window.stepAudio);
  assert.ok(samples.play.length > 0 && samples.play.every((duration) => duration <= 0.1651));
  assert.ok(samples.stop.length > 0);
  console.log('✓ 双指触控切换奔跑，松开奔跑键仍持续，二次点击走路并恢复体力');

  const before = await snapshot();
  await pick('#btnHudToMenu').tap();
  await waitVisible('#confirm');
  await pick('#btnConfirmCancel').tap();
  await waitVisible('#hud');
  assert.deepEqual(await snapshot(), before);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(250);
  await page.keyboard.up('KeyW');

  await page.evaluate(({ saveKey }) => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === saveKey && window.rejectSave) throw new DOMException('test quota', 'QuotaExceededError');
      return set.call(this, key, value);
    };
    window.rejectSave = true;
  }, { saveKey });
  await pick('#btnHudToMenu').tap();
  await waitVisible('#confirm');
  await pick('#btnConfirmOk').tap();
  await waitVisible('#hud');
  assert.deepEqual(await snapshot(), before);
  assert.match(await pick('#notice').textContent(), /存档失败/);

  await page.evaluate(() => { window.rejectSave = false; });
  await pick('#btnHudToMenu').tap();
  await waitVisible('#confirm');
  await pick('#btnConfirmOk').tap();
  await waitVisible('#menu');
  assert.ok((await snapshot()).snapshot.player.x > start.x + 0.3);
  assert.deepEqual(errors, []);
  console.log('✓ 取消继续游戏；保存失败留在游戏；成功保存后返回菜单');
} finally {
  await browser.close();
}
