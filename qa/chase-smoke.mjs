import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const sources = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const { generate, CELL_SIZE_METERS, isWalkable } = await sources.ssrLoadModule('/src/logic/maze.ts');
const { createLevel0 } = await sources.ssrLoadModule('/src/logic/level.ts');
const { chooseEncounterStart } = await sources.ssrLoadModule('/src/logic/encounter.ts');
await sources.close();

const seed = 7;
const grid = generate(seed, { w: 44, h: 58 });
const level = createLevel0(grid, grid.spawn.x, grid.spawn.y, seed);
const exit = level.props.find((prop) => prop.id === 'exit');
const doorPlayer = {
  x: exit.x - exit.wall.dx * 1.65, z: exit.z - exit.wall.dz * 1.65,
  yaw: Math.atan2(exit.wall.dz, exit.wall.dx), pitch: 0,
};
const chasePlayer = { x: 25.5, z: 115.5, yaw: 0, pitch: 0 };
const start = chooseEncounterStart(grid, chasePlayer, undefined, () => 0.05);
assert.ok(start, 'fixture has a reachable spawn');
chasePlayer.yaw = Math.atan2((start.y + 0.5) * CELL_SIZE_METERS - chasePlayer.z, (start.x + 0.5) * CELL_SIZE_METERS - chasePlayer.x);

function makeSlot(player, powered) {
  return {
    id: 'chase-test', name: 'Chase smoke', note: '', createdAt: 1, updatedAt: 1, playTime: 0,
    snapshot: {
      seed, levelId: 'level-0', player,
      inventory: { slots: [null, null, null, null, null], selected: 0 },
      torch: { on: true, charge: 1 }, archives: [],
      quest: { id: 'level0-main', steps: powered ? [
        { id: 'breakers', done: true, progress: 2 }, { id: 'mains', done: true, progress: 1 },
      ] : [] },
      propStates: powered ? { 'breaker-1': 'active', 'breaker-2': 'active', mains: 'active' } : {},
    },
  };
}

const base = 'http://backrooms.test/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 915, height: 412 }, hasTouch: true });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (/Shader Error|INVALID_OPERATION/.test(message.text())) errors.push(message.text());
});

try {
  await page.route(`${base}**`, async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const path = pathname === '/' ? 'index.html' : pathname.slice(1);
    const contentType = { html: 'text/html', css: 'text/css', js: 'text/javascript', ogg: 'audio/ogg', flac: 'audio/flac', webp: 'image/webp', glb: 'model/gltf-binary' }[path.split('.').at(-1)];
    try {
      const body = await readFile(new URL(`../dist/${path}`, import.meta.url));
      return route.fulfill({ contentType, body });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  await page.addInitScript(() => {
    localStorage.setItem('backrooms.settings.v1', JSON.stringify({ quality: 'low', fpsCap: 30 }));
    const nativeRaf = window.requestAnimationFrame.bind(window);
    const now = performance.now.bind(performance);
    let offset = 0;
    window.addPlayTime = (milliseconds) => { offset += milliseconds; };
    window.requestAnimationFrame = (callback) => nativeRaf((time) => callback(time + offset));
    Object.defineProperty(performance, 'now', { value: () => now() + offset });
    Math.random = () => 0.05;
    const start = AudioBufferSourceNode.prototype.start;
    const connect = AudioBufferSourceNode.prototype.connect;
    const filters = new WeakMap();
    window.voiceEvents = { chase: 0, chaseStopped: 0, growl: 0, door: 0, hum: 0, humStopped: 0, execution: 0 };
    const stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function (...args) {
      if (this.loop && Math.abs((this.buffer?.duration ?? 0) - 11.4) < 0.06) window.voiceEvents.humStopped += 1;
      if (this.loop && Math.abs((this.buffer?.duration ?? 0) - 20.92) < 0.05) window.voiceEvents.chaseStopped += 1;
      return stop.apply(this, args);
    };
    AudioBufferSourceNode.prototype.connect = function (destination, ...args) {
      if (destination instanceof BiquadFilterNode) filters.set(this, destination.frequency.value);
      return connect.call(this, destination, ...args);
    };
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.loop && Math.abs((this.buffer?.duration ?? 0) - 20.92) < 0.05) window.voiceEvents.chase += 1;
      if (this.loop && Math.abs((this.buffer?.duration ?? 0) - 11.4) < 0.06) window.voiceEvents.hum += 1;
      if (!this.loop && args.length === 0 && Math.abs((this.buffer?.duration ?? 0) - 0.94) < 0.06) {
        window.voiceEvents.execution += 1;
      }
      if (args.length === 3 && [720, 1100, 3650].includes(filters.get(this))) window.voiceEvents.growl += 1;
      if (args.length === 2 && filters.get(this) === 285) window.voiceEvents.door += 1;
      return start.apply(this, args);
    };
  });
  await page.goto(base + "?w=44&h=58");

  async function enter(slot) {
    await page.evaluate((saved) => localStorage.setItem('backrooms.saves.v1', JSON.stringify([saved])), slot);
    await page.locator('#menu [data-action="start"]').tap();
    await page.locator('#saveList [data-save]').first().tap();
    await page.locator('#btnContinue').tap();
    await page.waitForFunction(() => document.querySelector('#view')?.dataset.entityModel === 'tendril' &&
      !document.querySelector('#hud').classList.contains('hidden'), null, { timeout: 45_000 });
  }

  await enter(makeSlot(doorPlayer, true));
  await page.getByRole('button', { name: '推开门' }).tap();
  await page.getByText('你离开了这一层', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('backrooms.saves.v1'))[0].snapshot.propStates.exit), 'open');
  assert.equal(await page.evaluate(() => window.voiceEvents.door), 1);
  console.log('✓ 墙上出口可交互，播放开门声并保存已开启状态');

  await page.reload();
  const niche = level.hideSpots[0];
  const approach = { x: niche.entryX - niche.wall.dx * 1.15, z: niche.entryZ - niche.wall.dz * 1.15,
    yaw: niche.yaw, pitch: -0.11 };
  await enter(makeSlot(approach, false));
  await page.locator('#levelCard').waitFor({ state: 'hidden' });
  if (process.env.BACKROOMS_CAPTURE) {
    await page.screenshot({ path: `${process.env.BACKROOMS_CAPTURE}/Backrooms-niche-fixed.png` });
  }
  await page.locator('#btnCrouch').tap();
  await page.waitForFunction(() => document.getElementById('btnCrouch').getAttribute('aria-label') === '离开');
  await page.locator('#btnCrouch').tap();
  await page.waitForFunction(() => document.getElementById('btnCrouch').getAttribute('aria-label') === '蹲下');
  await page.reload();
  await enter(makeSlot(approach, false));
  await page.locator('#btnCrouch').tap();
  await page.waitForFunction(() => document.getElementById('btnCrouch').getAttribute('aria-label') === '离开');
  await page.locator('#btnHudToMenu').tap();
  await page.locator('#btnConfirmOk').tap();
  await page.locator('#menu').waitFor({ state: 'visible' });
  const savedOutside = await page.evaluate(() => JSON.parse(localStorage.getItem('backrooms.saves.v1'))[0].snapshot.player);
  assert.ok(isWalkable(grid, Math.floor(savedOutside.x / 3), Math.floor(savedOutside.z / 3)));
  assert.equal(savedOutside.x, niche.entryX);
  assert.equal(savedOutside.z, niche.entryZ);
  console.log('✓ 凹室可进入、离开和从内部保存；站立读档点在走廊');

  await page.reload();
  const checkpoint = makeSlot(chasePlayer, false);
  await enter(checkpoint);
  const encounterState = () => page.locator('#view').getAttribute('data-encounter');
  assert.equal(await encounterState(), 'protected');
  await page.locator('#btnSettings').tap();
  await page.evaluate(async () => {
    window.addPlayTime(61000);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await page.locator('#btnCloseSettings2').tap();
  assert.equal(await encounterState(), 'protected');
  await page.evaluate(() => window.addPlayTime(55000));
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await encounterState(), 'protected');
  assert.equal(await page.evaluate(() => window.voiceEvents.growl), 0);
  assert.equal(await page.evaluate(() => window.voiceEvents.chase), 0);
  await page.evaluate(() => window.addPlayTime(5000));
  await page.waitForFunction(() => document.getElementById('view').dataset.encounter === 'active');
  await page.waitForFunction(() => window.voiceEvents.growl >= 1 && window.voiceEvents.chase === 1);
  await page.getByRole('heading', { name: 'M.E.G. MEMBER DECEASED' }).waitFor();
  const voices = await page.evaluate(() => window.voiceEvents);
  assert.ok(voices.chase === 1 && voices.chaseStopped === 1 && voices.growl >= 1 && voices.door === 0 && voices.execution === 1);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('backrooms.saves.v1'))[0].updatedAt), checkpoint.updatedAt);
  const captured = await page.locator('#deathTapeFrame').evaluate(async (frame) => {
    const canvas = frame.getContext('2d');
    const first = canvas.getImageData(0, 0, frame.width, frame.height).data;
    const motion = await new Promise((resolve) => {
      const start = performance.now();
      function tick() {
        const latest = canvas.getImageData(0, 0, frame.width, frame.height).data;
        if (latest.some((value, index) => index % 16 === 0 && Math.abs(value - first[index]) > 15)) resolve(true);
        else if (performance.now() - start > 1100) resolve(false);
        else requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
    return motion && first.some((value, index) => index % 4 !== 3 && value > 34);
  });
  assert.ok(captured, 'CRT plays changing captured frames from the actual execution');
  await page.waitForFunction(() => document.getElementById('deathMode').textContent.includes('PAUSE'));
  await page.getByRole('button', { name: '返回主菜单', exact: true }).filter({ visible: true }).waitFor();
  for (const viewport of [{ width: 640, height: 280 }, { width: 915, height: 412 }]) {
    await page.setViewportSize(viewport);
    const set = await page.locator('.death-tape__set').boundingBox();
    assert.ok(Math.abs(set.x + set.width / 2 - viewport.width / 2) < 2);
    assert.ok(set.y >= 0 && set.y + set.height <= viewport.height && set.width >= viewport.width * 0.65);
  }
  if (process.env.BACKROOMS_CAPTURE) await page.screenshot({ path: `${process.env.BACKROOMS_CAPTURE}/Backrooms-death-tape.png` });
  await page.getByRole('button', { name: '重活', exact: true }).tap();
  await page.locator('#hud').waitFor({ state: 'visible' });
  assert.equal(await encounterState(), 'protected');
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await encounterState(), 'protected');
  await page.locator('#btnHudToMenu').tap();
  await page.locator('#btnConfirmOk').tap();
  await page.locator('#menu').waitFor({ state: 'visible' });
  assert.deepEqual(errors, []);
  console.log('✓ 60 秒保护、到时刷新、追逐嘶吼和录像，以及死亡重试重新保护');

  await page.reload();
  await enter(checkpoint);
  await page.evaluate(() => window.addPlayTime(61000));
  await page.getByRole('heading', { name: 'M.E.G. MEMBER DECEASED' }).waitFor();
  await page.getByRole('button', { name: '返回主菜单', exact: true }).filter({ visible: true }).tap();
  await page.locator('#menu').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#deathTapeFrame').getAttribute('width'), '1');
  console.log('✓ 死亡录像可返回主菜单并立即释放录像帧');

  await page.reload();
  const corridor = makeSlot({ x: 118.5, z: 4.5, yaw: 0, pitch: 0 }, false);
  await enter(corridor);
  const view = page.locator('#view');
  const nightmareState = () => view.getAttribute('data-nightmare');
  await page.evaluate(() => window.addPlayTime(61000));
  await page.waitForFunction(() => document.getElementById('view').dataset.encounter === 'active');
  assert.equal(await nightmareState(), 'idle');
  await page.locator('#btnTorch').tap();
  await page.evaluate(() => window.addPlayTime(2100));
  await page.waitForFunction(() => document.getElementById('view').dataset.nightmare === 'active');
  if (process.env.BACKROOMS_CAPTURE) {
    await page.locator('#levelCard').waitFor({ state: 'hidden' });
    await page.screenshot({ path: `${process.env.BACKROOMS_CAPTURE}/Backrooms-nightmare-preview.png` });
  }
  await page.locator('#btnTorch').tap();
  await page.waitForFunction(() => document.getElementById('view').dataset.nightmare === 'idle');
  console.log('✓ 梦魇在手电照亮时不刷新，关闭手电后在暗处出现，再次照亮即消失');

  await page.reload();
  const low = makeSlot(chasePlayer, false);
  low.snapshot.sanity = 0.18;
  await enter(low);
  await page.waitForFunction(() => document.querySelector('#sanityOverlay')?.dataset.flash === '0');
  await page.waitForFunction(() => !document.querySelector('#sanityOverlay')?.dataset.flash);
  await page.waitForFunction(() => document.querySelector('#sanityOverlay')?.dataset.flash === '1');
  assert.equal(await page.evaluate(() => window.voiceEvents.hum), 0);
  console.log('✓ 低理智时笑魇分开闪现并轮换位置，归零嗡鸣尚未启动');

  await page.reload();
  const lost = makeSlot(chasePlayer, false);
  lost.snapshot.sanity = 0;
  lost.snapshot.inventory.slots[0] = { id: 'almond_water', count: 1 };
  await enter(lost);
  const overlay = page.locator('#sanityOverlay');
  await overlay.waitFor({ state: 'visible' });
  await page.waitForFunction(() => window.voiceEvents.hum === 1);
  assert.equal(await page.locator('[role=meter][aria-label="理智"]').getAttribute('aria-valuenow'), '0');
  await page.evaluate(() => window.addPlayTime(65000));
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await encounterState(), 'protected');
  assert.equal(await page.evaluate(() => window.voiceEvents.chase), 0);
  await page.locator('#levelCard').waitFor({ state: 'hidden' });
  if (process.env.BACKROOMS_CAPTURE) {
    await page.waitForFunction(() => {
      const canvas = document.getElementById('sanityOverlay');
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      return data.some((value, index) => index % 4 === 3 && value > 200);
    });
    await page.screenshot({ path: `${process.env.BACKROOMS_CAPTURE}/Backrooms-sanity-preview.png` });
  }

  await page.locator('#btnSettings').tap();
  await overlay.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.voiceEvents.humStopped), 1);
  await page.locator('#btnCloseSettings2').tap();
  await overlay.waitFor({ state: 'visible' });
  await page.waitForFunction(() => window.voiceEvents.hum === 2);
  await page.locator('#hudTools [data-panel="bag"]').tap();
  await page.locator('[data-use-water]').tap();
  await page.locator('#btnHudPanelClose').tap();
  await overlay.waitFor({ state: 'hidden' });
  assert.ok(Number(await page.locator('[role=meter][aria-label="理智"]').getAttribute('aria-valuenow')) >= 45);
  assert.equal(await page.evaluate(() => window.voiceEvents.humStopped), 2);
  await page.locator('#btnHudToMenu').tap();
  await page.locator('#btnConfirmOk').tap();
  await page.locator('#menu').waitFor({ state: 'visible' });
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('backrooms.saves.v1'))[0].snapshot.sanity >= 0.45));
  assert.deepEqual(errors, []);
  console.log('✓ 理智归零只显示屏幕笑颜与嗡鸣，暂停时卸下效果，杏仁水恢复并保存');

} finally {
  await browser.close();
}
