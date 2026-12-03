import test from 'node:test';
import assert from 'node:assert/strict';
import {orderingView} from '../public/customer-admin.js';

async function printFixture(t, images) {
 const original={fetch:globalThis.fetch,document:globalThis.document,window:globalThis.window};
 t.after(()=>{for(const [key,value] of Object.entries(original)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}});
 let prints=0;const errors=[];const button={disabled:false,textContent:'Print table cards'};
 globalThis.fetch=async url=>({ok:true,json:async()=>url.endsWith('ordering-config')?{restaurantId:1}:[]});
 globalThis.document={querySelector:selector=>selector==='#print-tables'?button:selector==='#refresh-requests'?{}:null,querySelectorAll:selector=>selector==='.qr-card img'?images:[]};
 globalThis.window={print:()=>{prints++;}};
 const view=await orderingView({user:{role:'owner'}},async()=>{},error=>errors.push(error.message));view.bind();
 return {button,errors,get prints(){return prints;},run:()=>button.onclick({currentTarget:button})};
}
test('table card printing waits for QR images to finish decoding',async t=>{
 let ready;const pending=new Promise(resolve=>{ready=resolve;});
 const f=await printFixture(t,[{decode:()=>pending,naturalWidth:360}]);
 const result=f.run();assert.equal(f.prints,0);assert.equal(f.button.disabled,true);
 ready();await result;assert.equal(f.prints,1);assert.equal(f.button.disabled,false);assert.deepEqual(f.errors,[]);
});
test('failed QR images prevent a blank printout and show a useful error',async t=>{
 const f=await printFixture(t,[{decode:async()=>{throw new Error('load failed');},naturalWidth:0}]);
 await f.run();assert.equal(f.prints,0);assert.match(f.errors[0],/QR images could not load/);assert.equal(f.button.disabled,false);
});
test('empty table list does not open a blank print dialog',async t=>{
 const f=await printFixture(t,[]);await f.run();assert.equal(f.prints,0);assert.match(f.errors[0],/Create a table QR/);
});
