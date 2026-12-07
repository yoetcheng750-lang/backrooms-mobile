/** Real media, HTML and CSS regression. Does not initialize the WebGL game. */
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { chromium } from 'playwright';
const root = new URL('../', import.meta.url);
const html = (await readFile(new URL('index.html', root), 'utf8')).replace('<script type="module" src="/src/main.ts"></script>', '');
const code = stripTypeScriptTypes(await readFile(new URL('src/ui/levelIntro.ts', root), 'utf8'), {mode:'transform'});
const mp4 = new URL('public/intro/level0-arrival.mp4', root);
const size = (await stat(mp4)).size;
const poster = await readFile(new URL('public/intro/level0-arrival.png', root));
const css = await readFile(new URL('src/style.css',root));
let failed = false;
const server = createServer((req,res)=>{
  const path = req.url?.split('?')[0];
  const respond = (type,body)=>{res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body);};
  if(path==='/') return respond('text/html',html);
  if(path==='/src/style.css') return respond('text/css',css);
  if(path==='/intro.js') return respond('text/javascript',code);
  if(path==='/intro/level0-arrival.png') return respond('image/png',poster);
  if(path==='/intro/level0-arrival.mp4' && !failed) {
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(size-1,Number(range[2])) : size-1;
    if(start>end) {res.writeHead(416,{'Content-Range':`bytes */${size}`});return res.end();}
    const headers = {'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,'Cache-Control':'no-store'};
    if(range) headers['Content-Range']=`bytes ${start}-${end}/${size}`;
    res.writeHead(range?206:200,headers);
    const stream=createReadStream(mp4,{start,end});
    res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);return;
  }
  res.writeHead(404);res.end();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base = `http://127.0.0.1:${server.address().port}/`;
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:915,height:412},hasTouch:true});
  const errors=[]; page.on('pageerror', e=>errors.push(e.message));
  await page.goto(base);
  await page.evaluate(async()=>{
    const {createLevelIntro,shouldPlayLevelIntro}=await import('/intro.js');
    if(!shouldPlayLevelIntro(true,'level-0',false)||shouldPlayLevelIntro(false,'level-0',false)||shouldPlayLevelIntro(true,'level-1',false)||shouldPlayLevelIntro(true,'level-2',false)||shouldPlayLevelIntro(true,'level-0',true)) throw Error('Incorrect entry rules');
    document.dispatchEvent(new Event('backrooms:boot-ready'));
    document.getElementById('startup')?.remove();
    document.getElementById('loading').classList.remove('hidden');
    window.ctrl=createLevelIntro(...['levelIntro','levelIntroVideo','levelIntroPoster','levelIntroSkip'].map(id=>document.getElementById(id)));
    window.ctrl.prime();
  });
  await page.waitForFunction(()=>document.getElementById('levelIntroVideo').readyState>=2 && document.getElementById('levelIntroPoster').naturalWidth===1920, null, {timeout:30000});
  const start = ()=>page.evaluate(()=>{window.abort=new AbortController();window.done=0;window.ctrl.play(abort.signal,.25).then(()=>done++);});
  await start();
  await page.waitForFunction(()=>document.getElementById('levelIntro').classList.contains('has-frame'));
  assert.deepEqual(await page.locator('#levelIntro').boundingBox(),{x:0,y:0,width:915,height:412});
  const cdp=await page.context().newCDPSession(page);
  const touchStart=()=>cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:200,y:150}]});
  const touchEnd=()=>cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await touchStart(); await page.waitForTimeout(450); await touchEnd(); await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>done),0);
  await page.locator('#levelIntroSkip').tap();
  await page.waitForFunction(()=>done===1);
  assert.ok(await page.locator('#loading').isVisible());
  assert.equal(await page.locator('#levelIntroVideo').getAttribute('src'),null);
  await page.evaluate(()=>ctrl.prime()); await start();
  await page.waitForFunction(()=>document.getElementById('levelIntroVideo').readyState>=2);
  // Use the real ended event while avoiding a further 30-second wait in CI.
  await page.evaluate(()=>{const v=document.getElementById('levelIntroVideo');v.currentTime=Math.max(0,v.duration-.2);});
  await page.waitForFunction(()=>done===1);
  await page.evaluate(()=>ctrl.prime()); await start(); await page.evaluate(()=>abort.abort());
  await page.waitForFunction(()=>done===1); assert.ok(!(await page.locator('#levelIntro').isVisible()));
  failed=true; await page.evaluate(()=>ctrl.prime()); await start(); await page.waitForFunction(()=>done===1);
  assert.ok(await page.locator('#loading').isVisible()); assert.deepEqual(errors,[]);
  console.log('PASS: Level 0 new archive gate, decoded poster, real MP4, full-screen cover, touch text skip / background touch ignored, natural end, abort and fallback');
} finally { await browser?.close(); server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
