import {test} from 'node:test';import assert from 'node:assert/strict';
import {parseEcbRates,fxQuote,convertFxMinor,displayFxSales,displayFxFinance} from '../src/cockpit-fx';
const xml=`<Cube><Cube time='2026-12-01'><Cube currency='USD' rate='1.0907'/><Cube currency='CNY' rate='7.2691'/><Cube currency='PHP' rate='69.547'/></Cube><Cube time='2026-11-30'><Cube currency='USD' rate='1.1'/><Cube currency='CNY' rate='7.3'/><Cube currency='PHP' rate='70'/></Cube></Cube>`;
test('reference rates keep source date, reject stale or missing currencies and convert money with exact decimal arithmetic',()=>{
 const days=parseEcbRates(xml),q=fxQuote(days,'2026-12-02','USD',['PHP']);assert.equal(q.date,'2026-12-01');assert.equal(convertFxMinor(10000,'PHP',q),157);assert.equal(convertFxMinor(-10000,'PHP',q),-157);assert.equal(convertFxMinor(null,'PHP',q),null);assert.equal(fxQuote(days,'2026-11-30','CNY',['PHP']).date,'2026-11-30');
 assert.throws(()=>fxQuote(days,'2026-12-12','USD',['PHP']),/及时/);assert.throws(()=>fxQuote(days,'2026-12-02','USD',['VND']),/VND/);assert.throws(()=>fxQuote(days,'2026-99-99','USD',['PHP']),/有效/);assert.throws(()=>parseEcbRates('<html>not rates</html>'));
});
test('display conversion preserves native financial records and unknown costs, and never mutates saved report data',()=>{
 const q=fxQuote(parseEcbRates(xml),'2026-12-02','CNY',['PHP']),data={shops:[{shop:'S',currency:'PHP',gross:10000,cancelled:1000,refund:0,net:9000}],groups:[{currency:'PHP',count:2}],daily:[{currency:'PHP',points:[{date:'2026-12-01',gross:10000,cancelled:1000,refund:0,net:9000,count:2}]}],orders:[{currency:'PHP',gross:10000}]};
 const converted=displayFxSales(data,q);assert.equal(data.shops[0].currency,'PHP');assert.equal(converted.shops[0].currency,'CNY');assert.equal(converted.shops[0].nativeAmounts.net,9000);assert.equal(converted.orders[0].currency,'PHP');assert.equal(converted.groups[0].net,converted.shops[0].net);
 const f=displayFxFinance({currency:'PHP',adSpend:10000,bonusUsed:1000,cash:9000,meta:100,fees:9100,commission:0,netSales:90000},q);assert.equal(f.fees,f.cash+f.meta);assert.equal(f.cash,f.adSpend-f.bonusUsed);assert.equal(f.nativeAmounts.fees,9100);
 assert.equal(displayFxFinance({currency:'PHP',adSpend:10000,bonusUsed:null,cash:null,meta:0,fees:null,netSales:90000},q).fees,null);
});
