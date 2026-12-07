import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const modules = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const { generate } = await modules.ssrLoadModule('/src/logic/maze.ts');
const { createLevel } = await modules.ssrLoadModule('/src/logic/level.ts');
const { openLevels } = await modules.ssrLoadModule('/src/logic/levels.ts');
await modules.close();
const seed = 7;
const maps = openLevels().map(map => {
  const grid = generate(seed, map.id === 'level-0' ? { w: 44, h: 58 } : map.size, map.style);
  return createLevel(grid, grid.spawn.x, grid.spawn.y, map, seed);
});
const steam = maps[2].props.find(prop => prop.id === 'steam-1');
const here = 'https://backrooms.test/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: [
  '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--autoplay-policy=no-user-gesture-required',
] });
try {
  const errors = [];
  let context;
  let page;

  async function openPage() {
    await context?.close();
    context = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (/Shader Error|INVALID_OPERATION/.test(message.text())) errors.push(message.text()); });
    await configurePage(page);
    return page;
  }

  async function configurePage(page) {
    await page.route(here + '**', async route => {
      const path = new URL(route.request().url()).pathname.slice(1) || 'index.html';
      if (path === 'intro/level0-arrival.mp4') return route.fulfill({ status: 404 });
      const types = { glb: 'model/gltf-binary', html: 'text/html', css: 'text/css', js: 'text/javascript', ogg: 'audio/ogg', flac: 'audio/flac', webp: 'image/webp' };
      try {
        await route.fulfill({ contentType: types[path.split('.').at(-1)], body: await readFile(new URL('../dist/' + path, import.meta.url)) });
      } catch {
        await route.fulfill({ status: 404, body: '' });
      }
    });
    await page.addInitScript(() => {
      localStorage.setItem('backrooms.settings.v1', JSON.stringify({ quality: 'low', fpsCap: 30, motionBlur: 0, difficulty: 'calm' }));
      Math.random = () => .09;
      const now = performance.now.bind(performance);
      const raf = window.requestAnimationFrame.bind(window);
      let offset = 0;
      window.accelerate = (frames) => new Promise(resolve => {
        function step() {
          offset += 460;
          if (--frames > 0) raf(step);
          else raf(resolve);
        }
        raf(step);
      });
      window.requestAnimationFrame = callback => raf(t => callback(t + offset));
      Object.defineProperty(performance, 'now', { value: () => now() + offset });
    });
  }
  function checkpoint(index, id, slots = [], known = [], props = {}, operation = {}, sanity = 1) {
    const level = maps[index];
    const def = level.props.find(p => p.id === id);
    assert.ok(def?.wall, id);
    const { dx, dz } = def.wall;
    const position = { x: def.x-dx*1.58, z: def.z-dz*1.58, yaw: Math.atan2(dz,dx), pitch: 0 };
    return {
      id: 'ops-test', name: '关卡回归', note: '', createdAt: 1, updatedAt: 1, playTime: 0,
      snapshot: { levelId: level.id, seed, player: position, sanity, operation,
        inventory: { selected: 0, slots: Array.from({length:5},(_,i)=>slots[i] ?? null) },
        torch: { on: true, charge: 1 }, archives: [], propStates: props,
        quest: { id: `level${index}-main`, steps: known.map(id => ({ id, progress: 3, done: true })) } },
    };
  }
  function exposedCheckpoint(steamAge) {
    const saved = checkpoint(2, steam.id, [], [], {}, steamAge === undefined ? {} : { steamAge });
    const { gx, gy, dx, dz } = steam.wall;
    saved.snapshot.player.x = (gx + .5) * 3 - dx * 1.17;
    saved.snapshot.player.z = (gy + .5) * 3 - dz * 1.17;
    return saved;
  }
  async function enter(save, query = '?w=44&h=58') {
    page = await openPage();
    await page.goto(here + query);
    await page.waitForLoadState('load');
    await page.evaluate(value => localStorage.setItem('backrooms.saves.v1',JSON.stringify([value])), save);
    await page.locator('#menu [data-action="start"]').tap();
    await page.locator('#saves').waitFor({ state: 'visible' });
    await page.locator('#saveList [data-save]').first().tap();
    await page.locator('#btnContinue').tap();
    await page.locator('#hud').waitFor({ state:'visible', timeout:45000 });
  }
  async function use(label) {
    const button = page.getByRole('button', { name: label, exact: true });
    await button.waitFor({ timeout:12000 });
    await button.tap();
  }
  const loadSave = () => page.evaluate(() => JSON.parse(localStorage.getItem('backrooms.saves.v1'))[0]);
  async function saveAndExit() {
    await page.locator('#btnSettings').tap();
    await page.locator('#btnToMenu').tap();
    await page.locator('#btnConfirmOk').tap();
    await page.locator('#menu').waitFor({ state:'visible' });
    return loadSave();
  }
  const batteries = [{ id:'power_cell', count:3 }];
  async function loadCells(finalButton) {
    for(let n=0;n<3;n+=1) await use(`装入任务电池（${n}/3）`);
    await use(finalButton);
  }
  function moveSave(saved, index, id) {
    return { ...saved, snapshot: { ...saved.snapshot, player: checkpoint(index,id).snapshot.player } };
  }
  if (!process.env.BACKROOMS_CAPTURE_ONLY && !process.env.LEVEL2_ONLY) {
    await enter(checkpoint(0,'mains',batteries,['breakers'],{'breaker-1':'active','breaker-2':'active'}));
    await loadCells('拉下总闸');
    let saved = await saveAndExit();
    assert.equal(saved.snapshot.operation.cells,3);
    assert.deepEqual(saved.snapshot.mapSize, { w: 44, h: 58 });
    assert.ok(maps[0].exitOptions.includes(saved.snapshot.operation.exitKey));
    assert.equal(saved.snapshot.inventory.slots[0],null);
    await enter(moveSave(saved,0,saved.snapshot.operation.exitKey), '');
    await use('推开逃生门');
    await page.getByText('LEVEL 1 · 宜居区',{exact:true}).waitFor({timeout:45000});
    assert.equal((await loadSave()).snapshot.levelId,'level-1');
    console.log('✓ Level 0 装电、恢复原地图尺寸后实际进入 Level 1');

    const alarm = maps[1].props.find(p=>p.feature==='alarm-car');
    await enter(checkpoint(1,alarm.id));
    await use('搜车 · 有防盗装置');
    await page.getByText(/汽车警报已触发/).waitFor();
    await enter(checkpoint(1,'light-1'));
    await use('启动区域照明');
    await page.getByRole('button',{name:'关闭区域照明',exact:true}).waitFor();
    saved = await saveAndExit();
    assert.ok(saved.snapshot.operation.circuits['light-1'] > 0);
    await enter(checkpoint(1,'mains',batteries));
    await loadCells('启动卷帘门');
    await page.getByText(/卷帘门开启中/).waitFor();
    await page.evaluate(()=>window.accelerate(155));
    saved = await saveAndExit();
    assert.ok(saved.snapshot.operation.exitKey);
    assert.equal(saved.snapshot.operation.shutter,0);
    await enter(moveSave(saved,1,saved.snapshot.operation.exitKey));
    await use('推开逃生门');
    await page.getByText('LEVEL 2 · 管道噩梦', {exact:true}).waitFor({timeout:45000});
    console.log('✓ Level 1 汽车警报、独立照明、卷帘门倒计时和转层');

  }
  if (!process.env.BACKROOMS_CAPTURE_ONLY) {
    await enter(exposedCheckpoint());
    await page.locator('#view[data-hound-model="glb"][data-entity-model="tendril"]').waitFor({ state: 'visible' });
    await page.getByText(/高压蒸汽 · 立即离开喷射区/).waitFor();
    let saved = await saveAndExit();
    assert.ok(saved.snapshot.operation.health < 1);
    assert.ok(saved.snapshot.operation.steamAge >= 5.8);
    console.log('✓ Level 2 贴对面墙仍受蒸汽伤害，喷射周期写入存档，实体模型正常加载');

    await enter(exposedCheckpoint(5.8));
    await page.locator('#deathTape').waitFor({ state: 'visible', timeout: 45_000 });
    await page.getByText(/高压蒸汽致死/).waitFor();
    console.log('✓ Level 2 旧档可进，按存档相位完整喷射可以致死');

    const niche = maps[2].hideSpots[0];
    const hide = checkpoint(2, 'wrench-cache');
    hide.snapshot.player = { x: niche.entryX, z: niche.entryZ, yaw: niche.yaw, pitch: 0 };
    await enter(hide);
    await use('蹲下');
    await use('离开');
    await page.getByRole('button', { name: '蹲下', exact: true }).waitFor();
    console.log('✓ Level 2 新洞口可以蹲进去并正常离开');

    // Count-only legacy archive: restore the first valve before using the second.
    const pipes = checkpoint(2,'isolation-2',[{id:'wrench',count:1}],[],{'isolation-1':'active'});
    delete pipes.snapshot.propStates;
    pipes.snapshot.quest.steps = [{id:'isolation',progress:1,done:false}];
    await enter(pipes);
    await use('关闭主回路隔离阀（1/2）· 任务目标');
    await page.getByText('两处主回路隔离阀已关闭。去应急控制系统装电池。',{exact:true}).waitFor();
    saved = await saveAndExit();
    assert.equal(saved.snapshot.propStates['isolation-2'],'active');
    assert.equal(saved.snapshot.propStates['isolation-1'],'active');
    saved.snapshot.inventory.slots[1] = {id:'power_cell',count:3};
    await enter(moveSave(saved,2,'mains'));
    await loadCells('启动应急供电');
    await page.getByText(/蒸汽过载倒计时/).waitFor();
    saved = await saveAndExit();
    assert.ok(saved.snapshot.operation.escape > 50 && saved.snapshot.operation.escape <= 60);
    await enter(moveSave(saved,2,saved.snapshot.operation.exitKey));
    await use('推开逃生门');
    await page.getByText('你离开了这一层',{exact:true}).waitFor({timeout:45000});
    console.log('✓ Level 2 旧档隔离阀恢复，启动 60 秒逃生，逃生门通关');

    await enter(checkpoint(0,'mains',[{id:'almond_water',count:1}],[],{}, {},0));
    assert.equal(await page.locator('#hudSanityValue').textContent(), '100%');
    console.log('✓ 低理智旧档按当前规则从满理智开始');
  }

  if (process.env.BACKROOMS_CAPTURE) {
    const directory = process.env.BACKROOMS_CAPTURE;
    await enter(checkpoint(0,'mains'));
    await page.locator('#levelCard').waitFor({state:'hidden'});
    await page.screenshot({path:`${directory}/Backrooms-Level0-panel.png`});
    const car = maps[1].props.find(p => p.feature === 'car');
    await enter(checkpoint(1,car.id));
    await page.locator('#levelCard').waitFor({state:'hidden'});
    await page.screenshot({path:`${directory}/Backrooms-Level1-parking.png`});
    await enter(checkpoint(2,'isolation-1',[{id:'wrench',count:1}]));
    await page.locator('#levelCard').waitFor({state:'hidden'});
    await page.screenshot({path:`${directory}/Backrooms-Level2-valve.png`});
    await enter(exposedCheckpoint(5.8));
    await page.locator('#deathTape').waitFor({ state: 'visible', timeout: 45_000 });
    await page.getByText(/高压蒸汽致死/).waitFor();
    await page.screenshot({path:`${directory}/Backrooms-death-reason.png`});
    console.log('✓ 完整蒸汽喷射触发死亡，蓝色录像片尾显示对应死因');
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
}
