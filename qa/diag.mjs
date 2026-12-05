import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = 'http://backrooms.test/';
const browser = await chromium.launch({
  args: ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 915, height: 412 }, hasTouch: true });
page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 200)));
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 300)));

await page.route(`${base}**`, async (route) => {
  const pathname = new URL(route.request().url()).pathname;
  const path = pathname === '/' ? 'index.html' : pathname.slice(1);
  const ext = path.split('.').at(-1);
  const contentType = { html: 'text/html', css: 'text/css', js: 'text/javascript' }[ext];
  try {
    const body = await readFile(new URL(`../dist/${path}`, import.meta.url));
    return route.fulfill({ contentType: contentType ?? 'application/octet-stream', body });
  } catch {
    return route.fulfill({ status: 404, body: '' });
  }
});

await page.goto(base);
await page.locator('#menu [data-action="settings"]').tap();
await page.locator('#qualityGroup [data-quality="low"]').tap();
await page.locator('#btnCloseSettings2').tap();
await page.locator('#menu [data-action="start"]').tap();
await page.locator('#btnNewSave').tap();
await page.locator('#saveName').fill('diag');
await page.locator('#btnSaveFormOk').tap();

for (let i = 0; i < 12; i += 1) {
  await page.waitForTimeout(5000);
  const state = await page.evaluate(() => ({
    hud: document.getElementById('hud')?.className,
    loading: document.getElementById('loading')?.className,
    loadingText: document.getElementById('loadingStage')?.textContent,
    err: document.getElementById('err')?.textContent?.slice(0, 160),
  }));
  console.log(`t=${(i+1)*5}s`, JSON.stringify(state));
  if (!state.hud?.includes('hidden')) break;
}
await browser.close();
