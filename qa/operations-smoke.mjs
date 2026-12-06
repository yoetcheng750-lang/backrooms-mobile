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
      const types = { glb: 'model/gltf-binary', html: 'text/html', css: 'text/css', js: 'text/javascript', ogg: 'audio/ogg', flac: 'audio/flac', webp: 'image/webp' };
      try {
        await route.fulfill({ contentType: types[path.split('.').at(-1)], body: await readFile(new URL('../dist/' + path, import.meta.url)) });
      } catch {
        await route.fulfill({ status: 404, body: '' });
      }
    });
    await page.addInitScript(() => {
      localStorage.setItem('backrooms.settings.v1', JSON.stringify({ quality: 'low', fpsCap: 30, motionBlur: 0 }));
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
  async function enter(save) {
    page = await openPage();
    await page.goto(here + '?w=44&h=58');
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
    await page.locator('#btnHudToMenu').tap();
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
    assert.ok(maps[0].exitOptions.includes(saved.snapshot.operation.exitKey));
    assert.equal(saved.snapshot.inventory.slots[0],null);
    await enter(moveSave(saved,0,saved.snapshot.operation.exitKey));
    await use('推开逃生门');
    await page.getByText('LEVEL 1 · 宜居区',{exact:true}).waitFor({timeout:45000});
    assert.equal((await loadSave()).snapshot.levelId,'level-1');
    console.log('✓ Level 0 插入三块任务电池，显现出口，实际进入 Level 1');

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
    await page.evaluate(()=>window.accelerate(44));
    saved = await saveAndExit();
    assert.ok(saved.snapshot.operation.exitKey);
    assert.equal(saved.snapshot.operation.shutter,0);
    await enter(moveSave(saved,1,saved.snapshot.operation.exitKey));
    await use('推开逃生门');
    await page.getByText('LEVEL 2 · 管道噩梦', {exact:true}).waitFor({timeout:45000});
    console.log('✓ Level 1 汽车警报、独立照明、卷帘门倒计时和转层');

  }
  if (!process.env.BACKROOMS_CAPTURE_ONLY) {
    const steam = maps[2].props.find(prop => prop.id === 'steam-1');
    const exposed = checkpoint(2, steam.id);
    exposed.snapshot.player.x = (steam.wall.gx + .5) * 3 - steam.wall.dx * 1.17;
    exposed.snapshot.player.z = (steam.wall.gy + .5) * 3 - steam.wall.dz * 1.17;
    await enter(exposed);
    await page.locator('#view[data-hound-model="glb"][data-entity-model="tendril"]').waitFor({ state: 'visible' });
    await page.getByText(/高压蒸汽 · 立即离开喷射区/).waitFor();
    let saved = await saveAndExit();
    assert.ok(saved.snapshot.operation.health < 1);
    console.log('✓ Level 2 贴对面墙仍受蒸汽伤害，猎犬 GLB 与窃皮者 GLB 均已加载');

    const niche = maps[2].hideSpots[0];
    const hide = checkpoint(2, 'wrench-cache');
    hide.snapshot.player = { x: niche.entryX, z: niche.entryZ, yaw: niche.yaw, pitch: 0 };
    await enter(hide);
    await use('蹲下');
    await use('离开');
    await page.getByRole('button', { name: '蹲下', exact: true }).waitFor();
    console.log('✓ Level 2 新洞口可以蹲进去并正常离开');

    // First closed valve plus one progress point. Reload a fixture that matches its persisted state.
    const pipes = checkpoint(2,'isolation-2',[{id:'wrench',count:1}],[],{'isolation-1':'active'});
    pipes.snapshot.quest.steps = [{id:'isolation',progress:1,done:false}];
    await enter(pipes);
    await use('使用管钳关闭阀门');
    await page.getByText('紧急旁路已启动。去应急控制系统。',{exact:true}).waitFor();
    saved = await saveAndExit();
    assert.equal(saved.snapshot.propStates['isolation-2'],'active');
    saved.snapshot.inventory.slots[1] = {id:'power_cell',count:3};
    await enter(moveSave(saved,2,'mains'));
    await loadCells('启动应急供电');
    await page.getByText(/蒸汽过载倒计时/).waitFor();
    saved = await saveAndExit();
    assert.ok(saved.snapshot.operation.escape > 35);
    await enter(moveSave(saved,2,saved.snapshot.operation.exitKey));
    await use('推开逃生门');
    await page.getByText('你离开了这一层',{exact:true}).waitFor({timeout:45000});
    console.log('✓ Level 2 管钳关闭隔离阀，启动 45 秒逃生，逃生门通关');

    await enter(checkpoint(0,'mains',[{id:'almond_water',count:1}],[],{}, {},0));
    await page.getByText(/理智耗尽/).waitFor();
    await page.locator('#hudTools [data-panel="bag"]').tap();
    await page.locator('[data-use-water]').tap();
    await page.locator('#btnHudPanelClose').tap();
    assert.ok(Number(await page.locator('[aria-label="理智"]').getAttribute('aria-valuenow')) >= 50);
    await page.getByText(/理智耗尽/).waitFor({state:'hidden'});
    console.log('✓ 理智归零倒计时，手持杏仁水恢复并脱险');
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
    await enter(checkpoint(0,'mains',[],[],{}, {},0));
    await page.evaluate(()=>window.accelerate(24));
    await page.locator('#deathTape').waitFor({state:'visible'});
    await page.getByText(/理智消耗殆尽，你被黑暗吞噬了/).waitFor();
    await page.locator('.death-tape__tube.ended').waitFor();
    await page.screenshot({path:`${directory}/Backrooms-death-reason.png`});
    console.log('✓ 归零满 10 秒触发死亡，蓝色录像片尾显示对应死因');
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
}
