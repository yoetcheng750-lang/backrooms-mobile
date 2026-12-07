/* Static cross-file gate. Run before compiling and packaging. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// TypeScript 7's native compiler may not expose the legacy JavaScript AST API.
let ts; try { ts = require('typescript'); } catch {}
const hasAst = typeof ts?.createSourceFile === 'function';
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const ids = new Map();
const tags = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<([\w-]+)\b([^>]*?)>/g)];
const attrs = str => Object.fromEntries([...str.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(m=>[m[1],m[2]]));
for (const [,tag,raw] of tags) {
  const a = attrs(raw);
  if (a.id) { assert.ok(!ids.has(a.id), `Duplicate HTML ID: ${a.id}`); ids.set(a.id, {tag,a}); }
}
const problems = []; let references = 0; let files = 0;
function requireId(id, where) { references++; if (!ids.has(id)) problems.push(`${where}: #${id} does not exist`); }
const source = dir => fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?source(path.join(dir,e.name)):[path.join(dir,e.name)]);
for (const file of source(path.join(root,'src')).filter(f=>f.endsWith('.ts')&&!f.endsWith('.test.ts'))) {
  files++;
  const text = fs.readFileSync(file,'utf8');
  if (!hasAst) {
    // The full compiler is a separate CI gate. Here check literal cross-file references without an AST.
    for (const m of text.matchAll(/\.(getElementById|querySelectorAll|querySelector|closest|matches)(?:<[^>]+>)?\(\s*(['"`])([^'"`]*?)\2/g)) {
      const where = `${path.relative(root,file)}:${text.slice(0,m.index).split('\n').length}`;
      if (m[3].includes('${')) continue;
      if (m[1] === 'getElementById') requireId(m[3],where);
      else for (const id of m[3].matchAll(/#([A-Za-z][\w-]*)/g)) requireId(id[1],where);
    }
    for (const m of text.matchAll(/\b(?:from|import)\s*['"](\.[^'"]+)['"]/g)) {
      const target = path.resolve(path.dirname(file),m[1]);
      if (![target,target+'.ts',target+'.js',path.join(target,'index.ts')].some(p=>fs.existsSync(p))) problems.push(`${file}: missing import ${m[1]}`);
    }
    continue;
  }
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  for (const d of sf.parseDiagnostics) problems.push(`${file}: ${ts.flattenDiagnosticMessageText(d.messageText,' ')}`);
  const visit = n => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text.startsWith('.')) {
      const target = path.resolve(path.dirname(file), n.moduleSpecifier.text);
      if (![target,target+'.ts',target+'.js',path.join(target,'index.ts')].some(p=>fs.existsSync(p))) problems.push(`${file}: missing import ${n.moduleSpecifier.text}`);
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const name = n.expression.name.text; const arg = n.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) {
        const where = `${path.relative(root,file)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line+1}`;
        if (name==='getElementById') requireId(arg.text,where);
        else if (['querySelector','querySelectorAll','closest','matches'].includes(name)) {
          for (const m of arg.text.matchAll(/#([A-Za-z][\w-]*)/g)) requireId(m[1],where);
        }
      }
    }
    ts.forEachChild(n,visit);
  }; visit(sf);
}
// Dynamic lookup families are intentionally enumerated, including template-generated labels.
for (const id of ['menu','saves','saveForm','confirm','settings','credits','layoutEditor','hudPanel','loading','deathTape',
  'startup','achievementToast','achvName','achvNote','achievementProgress','achievementList','btnEditSave','btnDeleteSave','btnContinue','btnForceLoad','rescueText','levelCards','formLevels', 'adaptiveResolution','vibration','saveSeed','btnRandomSeed','heartRow','heartBpm','deathAdvice',
  ...['stepVolume','entityVolume','environmentVolume'].flatMap(k=>[k,`${k}Value`])]) requireId(id,'dynamic UI contract');
for (const id of ['stepVolume','entityVolume','environmentVolume']) {
  const a=ids.get(id)?.a; if(a?.type!=='range'||a.min!=='0'||a.max!=='100') problems.push(`${id}: must be a 0..100 range`);
}
for(const id of ['adaptiveResolution','vibration','cameraShake']) if(ids.get(id)?.a.type!=='checkbox') problems.push(`${id}: must be checkbox`);
for(const [,tag,raw] of tags) { const a=attrs(raw); for(const key of ['aria-controls','aria-labelledby','aria-describedby','for']) if(a[key]) for(const id of a[key].split(/\s+/)) requireId(id,`${tag} ${key}`); }
const values = (key, filter) => tags.map(([,tag,raw])=>({tag,a:attrs(raw)})).filter(filter).map(x=>x.a[key]).filter(Boolean).sort();
assert.deepEqual(values('data-tab',x=>x.a['data-tab']),values('data-panel',x=>x.a.class?.split(/\s+/).includes('ui-panel')),'settings tabs/panels mismatch');
assert.deepEqual(values('data-panel',x=>x.tag==='button'&&x.a['data-panel']),['archive','bag','map','radio'],'HUD panel buttons');
assert.deepEqual(values('data-mode',x=>x.tag==='button'&&x.a['data-mode']),['compact','full','immersive'],'HUD modes');
// Asset filenames referenced through template paths must also exist. Fluorescent recorded hum is optional (synth fallback).
assert.ok(html.includes('class="startup__art" src="data:image/png;base64,'), 'startup art must be embedded');
assert.ok(!html.includes('id="startupVideo"'), 'native video must not reappear');
const assets = ['menu/background.webp','intro/startup.mp4','intro/level0-arrival.mp4','intro/level0-arrival.png','music/menu-long.ogg','music/level0-loop.ogg','models/hound.glb','models/tendril.glb','effects/smiler-reference.webp','effects/smiler-scare.webp','effects/dv-grain.png',
  ...[1,2,3,4].flatMap(i=>[`audio/step/carpet-${i}.ogg`,`audio/entity/growl-${i}.ogg`]),
  ...['lobby','warehouse','service'].map(s=>`audio/ambience/${s}.flac`),
  ...['sanity-hum','chase-signal','chase-pressure','bacteria-execution'].map(s=>`audio/event/${s}.ogg`),
  ...['door','wind'].flatMap(s=>[1,2].map(i=>`audio/world/${s}-${i}.ogg`)),
  ...['click1','rollover2','switch13'].map(s=>`sfx/${s}.ogg`),
  ...['wall','carpet','ceiling'].flatMap(s=>['color','normal'].map(t=>`materials/${s}-${t}.webp`))];
for(const asset of assets) if(!fs.existsSync(path.join(root,'public',asset))) problems.push(`Missing asset ${asset}`);
assert.deepEqual(problems,[],problems.join('\n'));
console.log(`Contract PASS (${hasAst?'AST':'literal fallback'}): ${files} source modules; ${ids.size} unique HTML IDs; ${references} ID references; ${assets.length} bundled assets; settings/HUD controls.`);
