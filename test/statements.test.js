import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../lib/store.js';
import {statement} from '../lib/statements.js';
import {createApp} from '../server.js';
function fixture(t){
  const s=openStore(':memory:');
  t.after(()=>s.db.close());
  const login={email:'owner@example.org',password:'demo-test-1234'};
  const u=s.setup({...login,name:'Owner',restaurant:'Test kitchen'});
  const get=(type,from='2024-02-29',to=from,filter='')=>statement(s,u,{type,from,to,filter});
  return {s,u,get,login};
}
test('sales use Pakistan payment day, Monday weeks and calendar months',t=>{
  const {s,u,get}=fixture(t);
  const order={type:'Dine-in',items:[{id:1,qty:1}],expectedTotal:590};
  s.createOrder(u,{...order,requestKey:'unpaid'});
  for(const stamp of ['2024-02-28T19:00:00Z','2024-02-29T19:00:00Z']){
    const {id}=s.createOrder(u,{...order,requestKey:stamp,payment:'Cash'});
    s.db.prepare('UPDATE orders SET paid_at=? WHERE id=?').run(stamp,id);
  }
  assert.equal(get('daily').rows.length,1);
  assert.equal(get('weekly').from,'2024-02-26');
  assert.equal(get('weekly').to,'2024-03-03');
  assert.equal(get('weekly').summary[0][1],2);
  assert.equal(get('monthly').to,'2024-02-29');
  assert.equal(get('monthly').summary[3][1],'590.00');
  assert.throws(()=>get('sales','2024-02-30'),/date range/);
  assert.throws(()=>statement(s,{...u,role:'cashier'},{type:'sales'}),/Owner/);
});
test('supplier credit is separate from account payments and inventory units reconcile',t=>{
  const {s,u,get}=fixture(t);
  const {id:itemId}=s.addStock(u,{name:'Milk',unit:'litre',quantity:5,minimum:1});
  const {id:purchaseId}=s.purchase(u,{supplier:'Dairy',invoice:'A1',date:'2024-02-28',requestKey:'p',lines:[{itemId,quantity:2,rate:200}],paid:100,method:'Cash'});
  s.supplierPayment(u,{purchaseId,amount:50,date:'2024-02-29',method:'Cash',requestKey:'pay'});
  s.expense(u,{date:'2024-02-29',category:'Bills',note:'Gas',amount:25,method:'Cash',requestKey:'e'});
  assert.deepEqual(get('suppliers').summary.map(x=>x[1]),['300.00','0.00','50.00','250.00']);
  assert.deepEqual(get('account').summary.map(x=>x[1]),['-100.00','0.00','75.00','-175.00']);
  s.db.exec("UPDATE stock_movements SET created_at=CASE WHEN kind='opening' THEN '2024-02-28' ELSE '2024-02-29' END");
  assert.deepEqual(get('inventory').rows[0],['Milk','litre',5,2,0,7]);
});
test('PDF endpoint requires login and delivers an attachment for an owner',async t=>{
  const {s,login}=fixture(t);
  const server=createApp(s,{});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/api/statements.pdf?type=account&from=2024-01-01&to=2024-01-31';
  assert.equal((await fetch(url)).status,401);
  const response=await fetch(url,{headers:{cookie:'ember_session='+s.login(login).token}});
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-disposition'),/^attachment;.*account.*pdf/);
  assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
});
