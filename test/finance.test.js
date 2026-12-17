import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../lib/store.js';

function fixture(t){
  const s=openStore(':memory:');
  t.after(()=>s.db.close());
  const u=s.setup({restaurant:'Cafe',name:'Owner',email:'owner@example.test',password:'sample-password'});
  const add=(name,unit)=>s.addStock(u,{name,unit,quantity:0,minimum:1}).id;
  const chicken=add('Chicken','kg'),buns=add('Buns','piece');
  const invoice={requestKey:'inv',supplier:'Fresh Foods',invoice:'INV-01',date:'2025-01-01',paid:1000,method:'Cash',
    lines:[{itemId:chicken,quantity:2.5,rate:700.25},{itemId:buns,quantity:10,rate:25}]};
  return {s,u,chicken,buns,invoice};
}
test('invoice receives stock once, stores per-unit prices and tracks instalments separately from expenses',t=>{
  const {s,u,chicken,invoice}=fixture(t);
  const {id}=s.purchase(u,invoice);
  assert.equal(s.purchase(u,invoice).id,id);
  assert.throws(()=>s.purchase(u,{...invoice,requestKey:'dup',supplier:'fresh foods'}),/already recorded/);
  assert.equal(s.inventory(u).find(x=>x.id===chicken).quantity,2.5);
  assert.equal(s.stockHistory(u,chicken)[0].delta,2.5);
  const payment={requestKey:'pay',date:'2025-02-01',purchaseId:id,amount:500,method:'Bank transfer'};
  s.supplierPayment(u,payment);s.supplierPayment(u,payment);
  const expense={requestKey:'rent',category:'Rent',date:'2025-02-01',note:'February',amount:25000,method:'Cash'};
  s.expense(u,expense);s.expense(u,expense);
  const {purchases,lines,payments,expenses}=s.finances(u);
  assert.equal(lines.find(l=>l.item_id===chicken).rate,70025);
  assert.equal(purchases[0].total,200063);
  assert.equal(purchases[0].paid,150000);
  assert.equal(payments.length,2);
  assert.equal(expenses.length,1);
  assert.equal(expenses[0].amount,2500000);
  assert.throws(()=>s.supplierPayment(u,{...payment,requestKey:'too much',amount:500.64}),/remaining/);
  s.supplierPayment(u,{...payment,requestKey:'final',amount:500.63});
  assert.equal(s.finances(u).purchases[0].paid,200063);
});
test('invalid invoices or payments leave no partial records',t=>{
  const {s,u,invoice}=fixture(t);
  assert.throws(()=>s.purchase(u,{...invoice,method:'invalid'}),/method/);
  assert.throws(()=>s.purchase(u,{...invoice,paid:3000}),/exceeds/);
  assert.throws(()=>s.purchase(u,{...invoice,lines:[invoice.lines[0],invoice.lines[0]]}),/once/);
  assert.equal(s.finances(u).purchases.length,0);
  assert.equal(s.inventory(u).every(i=>i.quantity===0),true);
  assert.equal(s.db.prepare('SELECT count(*) n FROM suppliers').get().n,0);
  assert.throws(()=>s.expense(u,{requestKey:'bad',date:'2025-02-30'}),/date/);
});
test('owner permissions and restaurant boundaries apply to read, stock and payments',t=>{
  const {s,u,invoice}=fixture(t);
  const cashier={...u,role:'cashier'};
  assert.throws(()=>s.finances(cashier),/Owner/);
  assert.throws(()=>s.purchase(cashier,invoice),/Owner/);
  assert.throws(()=>s.expense(cashier,{}),/Owner/);
  assert.throws(()=>s.supplierPayment(cashier,{}),/Owner/);
  const {id}=s.purchase(u,invoice);
  const other={...u,restaurant_id:Number(s.db.prepare("INSERT INTO restaurants(name) VALUES('Other')").run().lastInsertRowid)};
  assert.equal(s.finances(other).lines.length,0);
  assert.throws(()=>s.purchase(other,invoice),/active inventory/);
  assert.throws(()=>s.supplierPayment(other,{purchaseId:id,amount:100,date:invoice.date,requestKey:'foreign'}),/not found/);
});
