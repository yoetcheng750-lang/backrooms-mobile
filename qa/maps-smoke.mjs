import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const sources = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const { generate, CELL_SIZE_METERS, isWalkable } = await sources.ssrLoadModule('/src/logic/maze.ts');
const { getLevel, questIdFor } = await sources.ssrLoadModule('/src/logic/levels.ts');
const { createLevel } = await sources.ssrLoadModule('/src/logic/level.ts');
await sources.close();

const base = 'http://backrooms.test/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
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
    const contentType = { html: 'text/html', css: 'text/css', js: 'text/javascript', ogg: 'audio/ogg', webp: 'image/webp', glb: 'model/gltf-binary' }[path.split('.').at(-1)];
    try {
      const body = await readFile(new URL(`../dist/${path}`, import.meta.url));
      return route.fulfill({ contentType, body });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  await page.addInitScript(() => localStorage.setItem('backrooms.settings.v1', JSON.stringify({ quality: 'low', fpsCap: 30 })));
  await page.goto(base);

  const openSaves = () => page.locator('#menu [data-action="start"]').tap();
  const enterHUD = () => page.locator('#hud').waitFor({ state: 'visible', timeout: 45_000 });
  const leave = async () => {
    await page.locator('#btnHudToMenu').tap();
    await page.locator('#btnConfirmOk').tap();
    await page.locator('#menu').waitFor({ state: 'visible' });
  };

  for (const id of ['level-1', 'level-2']) {
    const map = getLevel(id);
    await openSaves();
    await page.locator('#btnNewSave').tap();
    await page.locator(`#formLevels [data-level="${id}"]`).tap();
    await page.locator('#saveName').fill(`Maps smoke ${id}`);
    await page.locator('#btnSaveFormOk').tap();
    await enterHUD();
    assert.equal(await page.locator('#hudLevel').textContent(), `${map.code} · ${map.name}`);
    assert.equal(await page.locator('#view').getAttribute('data-encounter'), 'protected');
    if (process.env.BACKROOMS_CAPTURE) {
      await page.locator('#levelCard').waitFor({ state: 'hidden' });
      await page.locator('#btnTorch').tap();
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await page.screenshot({ path: `${process.env.BACKROOMS_CAPTURE}/Backrooms-${id}-preview.png` });
    }
    await leave();
    const saved = await page.evaluate((name) => JSON.parse(localStorage.getItem('backrooms.saves.v1')).find((slot) => slot.name === name), `Maps smoke ${id}`);
    assert.equal(saved.snapshot.levelId, id);
    assert.equal(saved.snapshot.quest.id, questIdFor(map));

    const grid = generate(saved.snapshot.seed, map.size, map.style);
    const starter = createLevel(grid, grid.spawn.x, grid.spawn.y, map, saved.snapshot.seed).props.find((prop) => prop.id === 'locker-4');
    const yaw = Math.atan2(starter.wall.dz, starter.wall.dx);
    const point = { x: starter.x - 1.3 * starter.wall.dx, z: starter.z - 1.3 * starter.wall.dz, yaw, pitch: 0 };
    assert.ok(isWalkable(grid, Math.floor(point.x / CELL_SIZE_METERS), Math.floor(point.z / CELL_SIZE_METERS)));
    await page.evaluate(({ id, point }) => {
      const slots = JSON.parse(localStorage.getItem('backrooms.saves.v1'));
      slots.find((slot) => slot.id === id).snapshot.player = point;
      localStorage.setItem('backrooms.saves.v1', JSON.stringify(slots));
    }, { id: saved.id, point });
    await openSaves();
    await page.locator(`#saveList [data-save="${saved.id}"]`).tap();
    await page.locator('#btnContinue').tap();
    await enterHUD();
    assert.equal(await page.locator('#hudLevel').textContent(), `${map.code} · ${map.name}`);
    await page.getByRole('button', { name: '打开储物柜' }).tap();
    await page.locator('#hudTools [data-panel="bag"]').tap();
    assert.match(await page.locator('#hudPanelBody').innerText(), /电池/);
    assert.match(await page.locator('#hudPanelBody').innerText(), /杏仁水/);
    await page.locator('#btnHudPanelClose').tap();
    await leave();
    console.log(`✓ ${map.name} ${map.size.w}×${map.size.h} 可新建、继续并拾取电池和杏仁水`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
