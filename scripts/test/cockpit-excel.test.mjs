import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../apps/console/package.json',import.meta.url));
const ts=require('typescript');
const source=ts.transpileModule(readFileSync(new URL('../../apps/console/src/lib/cockpit-excel.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {workbook}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const apiRequire=createRequire(new URL('../../apps/api/package.json',import.meta.url));
const Excel=apiRequire('exceljs');
test('export is a real readable XLSX, preserves numeric cells, IDs, Unicode and rejects formula injection',async()=>{
 const bytes=workbook([['订单','金额','备注'],['000123',12.34,'=HYPERLINK("https://bad.invalid")'],['中文 & <参数>',null,'+cmd'],['最后',0,'文本\u0001']]);
 assert.equal(bytes[0],0x50);assert.equal(bytes[1],0x4b);
 const book=new Excel.Workbook();await book.xlsx.load(Buffer.from(bytes));const sheet=book.worksheets[0];assert.equal(sheet.getCell('A2').value,'000123');assert.equal(sheet.getCell('B2').value,12.34);assert.equal(sheet.getCell('C2').type,Excel.ValueType.String);assert.equal(sheet.getCell('A3').value,'中文 & <参数>');assert.equal(sheet.getCell('B3').value,null);assert.equal(sheet.getCell('B4').value,0);assert.equal(sheet.getCell('C4').value,'文本');
});
