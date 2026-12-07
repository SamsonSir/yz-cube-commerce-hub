import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../apps/console/package.json',import.meta.url));
const ts=require('typescript');
const path=new URL('../../apps/console/src/app/cockpit/table-sort.ts',import.meta.url);
const module=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}});
const {readTableSort,sortRows}=await import('data:text/javascript;base64,'+Buffer.from(module.outputText).toString('base64'));

test('numeric ordering runs before pagination, keeps equal rows stable and leaves missing values last', () => {
  const values=[null,5,19,0,1,5,-3,200,undefined,NaN];
  const input=values.map((amount,id)=>({amount,id}));
  const sorted=ascending=>sortRows(input,row=>row.amount,ascending);
  assert.deepEqual(sorted(false).slice(0,3).map(r=>r.id),[7,2,1]);
  assert.deepEqual(sorted(true).map(r=>r.id),[6,3,4,1,5,2,7,0,8,9]);
  assert.deepEqual(sorted(false).map(r=>r.id),[7,2,1,5,4,3,6,0,8,9]);
  assert.deepEqual(input.map(r=>r.id),values.map((_,i)=>i));
});

test('recover a table’s sort from the return URL without ordering by unavailable or hidden columns', () => {
  const query=new URLSearchParams({sortOrders:'+原始金额',sortRefunds:'-退款率'});
  assert.deepEqual(readTableSort(query.get('sortOrders'),''),{column:'原始金额',ascending:true});
  assert.deepEqual(readTableSort(query.get('sortRefunds'),''),{column:'退款率',ascending:false});
  assert.deepEqual(readTableSort(null,'变化'),{column:'变化',ascending:false});
  assert.deepEqual(readTableSort('invalid',''),{column:'',ascending:false});
  const rows=[{value:0},{value:2}];
  assert.strictEqual(sortRows(rows,undefined,false),rows);
});
