import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../lib/store.js';
import {createApp} from '../server.js';

function setup(t){
  const s=openStore(':memory:');
  t.after(()=>s.db.close());
  const login={email:'owner@example.org',password:'counter-test-123'};
  const u=s.setup({...login,name:'Owner',restaurant:'Counter Cafe'});
  const c=s.counter;
  const order={type:'Dine-in',requestKey:'first',items:[{id:1,qty:1}],expectedTotal:590};
  return {s,u,c,order,login};
}
const next={action:'next',printer:'Windows Thermal'};
test('paid receipts queue once, never on kitchen steps or unpaid orders',t=>{
  const {s,u,c,order}=setup(t);
  s.createOrder(u,{...order,requestKey:'before',payment:'Cash'});
  const {token}=c.configure(u,'enable');
  const unpaid=s.createOrder(u,order);
  s.status(u,unpaid.id,'preparing');
  assert.equal(c.agent(token,next).job,null);
  const payment={payment:'Cash',expectedTotal:590};
  s.collectPayment(u,unpaid.id,payment);s.collectPayment(u,unpaid.id,payment);
  const paid={...order,requestKey:'second',payment:'Card (external terminal)',type:'Delivery'};
  s.createOrder(u,paid);s.createOrder(u,paid);
  assert.equal(c.status(u).jobs.length,2);
  const {job}=c.agent(token,next);
  assert.ok(job.lines.includes('Counter Cafe'));
  assert.equal(job.rows[0].left,'Counter Cafe');
  assert.equal(job.rows.find(r=>r.kind==='total').right,'Rs. 590.00');
  assert.equal(job.rows.find(r=>r.kind==='heading').right,'PAID');
  assert.ok(job.lines.includes('The Classic Smash'));
  assert.ok(job.lines.includes('TOTAL  Rs. 590.00'));
  assert.ok(c.agent(token,next).job.lines.includes('Card (external terminal)'));
  assert.equal(c.agent(token,next).job,null);
  const ack={action:'finish',claim:job.claim,id:job.id,state:'submitted'};
  assert.throws(()=>c.agent(token,{...ack,claim:'wrong'}),/Unknown/);
  c.agent(token,ack);c.agent(token,ack);
  assert.equal(c.status(u).jobs[1].state,'submitted');
});
test('revocation, expiry and failed tests do not replay old receipts',t=>{
  const {u,s,c}=setup(t);
  assert.throws(()=>c.configure({...u,role:'cashier'},'enable'),/Owner/);
  const {token}=c.configure(u,'enable');
  c.configure(u,'test');
  s.db.exec('UPDATE counter_jobs SET created=0');
  assert.equal(c.agent(token,next).job,null);
  assert.equal(c.status(u).jobs[0].state,'expired');
  c.configure(u,'test');
  const {job}=c.agent(token,next);
  c.agent(token,{action:'finish',id:job.id,claim:job.claim,state:'failed'});
  assert.equal(c.agent(token,next).job,null);
  c.configure(u,'test');c.configure(u,'disable');
  assert.throws(()=>c.agent(token,next),/disconnected/);
  assert.equal(c.agent(c.configure(u,'enable').token,next).job,null);
  assert.equal(s.orders(u).length,0);
});
test('helper polls using only its printer key and cannot access POS settings',async t=>{
  const {s,u,c,login}=setup(t);
  const server=createApp(s,{});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const {token}=c.configure(u,'enable');
  c.configure(u,'test');
  const headers={authorization:'Bearer '+token,'content-type':'application/json'};
  assert.equal((await fetch(base+'counter',{headers})).status,401);
  const reply=await fetch(base+'counter-agent',{method:'POST',headers,body:JSON.stringify(next)});
  assert.equal(reply.status,200);
  assert.ok((await reply.json()).job.lines.includes('TEST RECEIPT'));
  const script=await fetch(base+'counter-helper',{headers:{cookie:'ember_session='+s.login(login).token}});
  assert.equal(script.status,200);
  assert.match(await script.text(),/StandardPrintController/);
});

test('Pay Now selects exactly one print path, including retries and recovery',async t=>{
  const {s,u,c,login,order}=setup(t);
  const server=createApp(s,{});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const headers={cookie:'ember_session='+s.login(login).token,'content-type':'application/json'};
  async function submit(data){
    const r=await fetch(base+'orders',{method:'POST',headers,body:JSON.stringify(data)});
    assert.equal(r.status,201);
    return r.json();
  }
  const paid={...order,payment:'Cash'};
  assert.equal((await submit(paid)).receiptPrinter,'browser');
  assert.equal((await submit({...order,requestKey:'unpaid'})).receiptPrinter,undefined);
  assert.equal((await submit({...paid,orderDate:'2024-01-01',requestKey:'past'})).receiptPrinter,undefined);
  c.configure(u,'enable');
  const card={...paid,payment:'Card (external terminal)',requestKey:'card'};
  assert.equal((await submit(card)).receiptPrinter,'counter');
  assert.equal((await submit(card)).receiptPrinter,'counter');
  const recovered=await fetch(base+'order-request?key=card',{headers});
  assert.equal((await recovered.json()).order.receiptPrinter,'counter');
  assert.equal(c.status(u).jobs.length,1);
});
