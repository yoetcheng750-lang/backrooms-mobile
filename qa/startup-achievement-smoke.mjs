/** Tests the real HTML/CSS and targeted source modules without initializing WebGL. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { stripTypeScriptTypes } from 'node:module';
const base = 'http://backrooms.test/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 915, height: 412 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(`${base}**`, async route => {
    const path = new URL(route.request().url()).pathname;
    try {
      if (path === '/') {
        const html = (await readFile(new URL('../index.html', import.meta.url), 'utf8')).replace('<script type="module" src="/src/main.ts"></script>', '');
        return route.fulfill({contentType:'text/html', body:html});
      }
      if (path.startsWith('/src/') && !path.endsWith('.css')) {
        const source = await readFile(new URL(`..${path.endsWith('.ts') ? path : path + '.ts'}`, import.meta.url), 'utf8');
        const body = stripTypeScriptTypes(source.replaceAll('import.meta.env.BASE_URL', "'/'"), { mode: 'transform' });
        return route.fulfill({contentType:'text/javascript', body});
      }
      const body = await readFile(new URL(path.startsWith('/src/') ? `..${path}` : `../public${path}`, import.meta.url));
      return route.fulfill({contentType:path.endsWith('.css')?'text/css':'audio/ogg',body});
    } catch { return route.fulfill({status:404,body:''}); }
  });
  await page.goto(base);
  assert.equal(await page.locator('#startup video').count(), 0);
  assert.ok(await page.locator('.startup__art').evaluate(img => img.complete && img.naturalWidth === 960));
  await page.evaluate(async () => {
    const {playStartup} = await import('/src/ui/startup');
    window.startupFinished = 0;
    playStartup(document.getElementById('startup'), () => window.startupFinished++);
  });
  await page.locator('#startup').click();
  await page.locator('#startup').waitFor({state:'detached'});
  assert.equal(await page.evaluate(() => window.startupFinished),1);
  await page.reload();
  await page.evaluate(async () => {
    const {playStartup} = await import('/src/ui/startup');
    playStartup(document.getElementById('startup'), () => {});
  });
  await page.locator('#startup').waitFor({state:'detached'});
  await page.evaluate(async () => {
    const {createAchievementToast} = await import('/src/ui/achievementToast');
    const {loadUnlocked,saveUnlocked} = await import('/src/logic/achievements');
    const ids = new Set(['first-step','first-loot']);
    if (!saveUnlocked(ids) || loadUnlocked().size !== 2) throw new Error('成就持久化失败');
    window.toast = createAchievementToast(document.getElementById('achievementToast'),document.getElementById('achvName'),document.getElementById('achvNote'),()=>{throw Error('音频异常模拟')});
    toast.setAvailable(true);
    toast.enqueue('first-step'); toast.enqueue('first-loot'); toast.enqueue('first-loot');
  });
  await page.locator('#achievementToast.show').waitFor({state:'visible'});
  assert.equal(await page.locator('#achvName').textContent(),'第一次行走');
  await page.evaluate(() => toast.setAvailable(false));
  await page.locator('#achievementToast').waitFor({state:'hidden'});
  await page.evaluate(() => toast.setAvailable(true));
  assert.equal(await page.locator('#achvName').textContent(),'第一次行走');
  await page.waitForFunction(() => document.getElementById('achvName').textContent === '第一次搜寻');
  await page.locator('#achievementToast').waitFor({state:'hidden',timeout:5000});
  assert.deepEqual(errors,[]);
  const decoded = await page.evaluate(async () => {
    const ctx = new AudioContext();
    try { return await Promise.all([1,2,3,4].map(async i => (await ctx.decodeAudioData(await (await fetch(`/audio/step/carpet-${i}.ogg`)).arrayBuffer())).duration)); }
    finally { await ctx.close(); }
  });
  assert.ok(decoded.every(d=>d>0));
  console.log('PASS: startup art + skip, achievement persistence + FIFO + pause + audio exception, 4 real OGG decodes');
} finally { await browser.close(); }
