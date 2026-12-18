import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../apps/console/package.json', import.meta.url));
const ts = require('typescript');
const source = readFileSync(new URL('../../apps/console/src/app/cockpit/commerce-ui/browser-folder.ts', import.meta.url),'utf8');
const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const mod = {exports:{}};
new Function('require','module','exports',js)(name => {
  if (name === './browser-folder-hash' || name === './browser-folder-transfer') return {};
  throw new Error(`Unexpected import ${name}`);
},mod,mod.exports);
const {handleSelection,inputSelection,familyFiles} = mod.exports;

async function paths(family) {
  const result = [];
  for await (const entry of familyFiles(family)) result.push(entry.path);
  return result;
}

test('PH folder selections expand the active products without reading excluded artwork', async () => {
  const file = (name, excluded = false) => ({kind:'file',name,async getFile() {
    assert.ok(!excluded,`Read excluded file ${name}`);
    return {name};
  }});
  const dir = (name, entries, excluded = false) => ({kind:'directory',name,async *values() {
    assert.ok(!excluded,`Entered excluded directory ${name}`);
    yield* entries;
  }});
  const rack = dir('水桶架',[dir('主图-A',[file('封面.jpg')]),dir('主图-B（偷）',[file('封面.jpg',true)],true),file('竞品.jpg',true)]);
  const product = dir('Y6ST010X', [dir('任意目录',[file('主图.jpg')])]);
  const packs = dir('产品套图',[rack,product,dir('不做的品！',[],true),dir('测品首图！！！',[],true)]);
  const root = dir('PH收纳文件',[packs,dir('产品实物图',[],true),dir('产品说明书+组装视频',[],true)]);
  for (const selected of [root,packs]) assert.deepEqual((await handleSelection(selected)).families.map(f=>f.name),['水桶架','Y6ST010X']);
  for (const selected of [rack,product]) assert.deepEqual((await handleSelection(selected)).families.map(f=>f.name),[selected.name]);
  assert.deepEqual(await paths((await handleSelection(root)).families[0]),['水桶架/主图-A/封面.jpg']);

  const files = ['产品套图/水桶架/主图-A/封面.jpg','产品套图/水桶架/主图-B（偷）/偷图.jpg',
    '产品套图/Y6ST010X/任意目录/主图.jpg','产品套图/不做的品！/图.jpg','产品套图/测品首图！！！/图.jpg',
    '产品说明书+组装视频/说明.pdf','产品实物图/图.jpg'];
  for (const [prefix,relative] of [['PH收纳文件/',files],['',files.filter(path=>path.startsWith('产品套图/'))],
    ['',files.filter(path=>path.startsWith('产品套图/水桶架/')).map(path=>path.replace('产品套图/',''))]]) {
    const chosen = inputSelection(relative.map(path=>({name:path.split('/').at(-1),webkitRelativePath:prefix+path})));
    assert.deepEqual(chosen.families.map(f=>f.name),relative.length > 2 ? ['水桶架','Y6ST010X'] : ['水桶架']);
    assert.deepEqual(await paths(chosen.families[0]),['水桶架/主图-A/封面.jpg']);
  }
});
