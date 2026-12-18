import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
// The browser's own file input shows its UI language ("Choose File"); visible pickers go through FilePicker.
test('console pages use the Chinese file picker instead of a visible native file input',()=>{
 const root=fileURLToPath(new URL('../../apps/console/src',import.meta.url)),bad=[];
 const walk=d=>{for(const e of readdirSync(d,{withFileTypes:true})){const p=join(d,e.name);if(e.isDirectory())walk(p);else if(p.endsWith('.tsx')&&!p.endsWith('components/ui/file-picker.tsx')){
  for(const m of readFileSync(p,'utf8').matchAll(/<input\b[^>]*type="file"[^>]*>/g))if(!/\bhidden\b|sr-only/.test(m[0]))bad.push(relative(root,p));}}};
 walk(root);assert.deepEqual(bad,[]);
});
